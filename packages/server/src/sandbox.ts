import { Asset } from '@stellar/stellar-sdk';
import type { FastifyInstance } from 'fastify';
import { buildApp, type AppExtras } from './app.ts';
import { OfflineChain } from './chain/offline.ts';
import { TestnetChain } from './chain/testnet.ts';
import type { Chain } from './chain/types.ts';
import { loadConfig, type ConfigInput, type SandboxConfig } from './config.ts';
import type { Ctx, SbxInfo } from './context.ts';
import { Jwt } from './jwt.ts';
import { Processor } from './processor.ts';
import { RpcSep45Verifier, type Sep45Verifier } from './sep45.ts';
import { findWasm } from './wasm.ts';
import { OfflineSettlement } from './settlement/offline.ts';
import { TestnetSettlement } from './settlement/testnet.ts';
import type { Settlement } from './settlement/types.ts';
import { loadOrCreateKeys, type SandboxKeys } from './keys.ts';
import { Recorder } from './recorder.ts';
import { Sessions } from './sessions.ts';
import { createStore, type Store } from './store/index.ts';

export interface SandboxOptions extends ConfigInput {
  /** Inject a chain (tests). Defaults to testnet or offline according to the mode. */
  chain?: Chain;
  /** Inject keys (tests). */
  keys?: SandboxKeys;
  /** Skip network setup on start (tests with an injected chain). */
  skipSetup?: boolean;
  /** Inject a settlement (tests). */
  settlement?: Settlement;
  /** Inject a SEP-45 verifier (tests). Testnet mode uses Stellar RPC simulation. */
  sep45Verifier?: Sep45Verifier;
}

export interface Sandbox {
  config: SandboxConfig;
  ctx: Ctx;
  app: FastifyInstance;
  extras: AppExtras;
  /** Lines describing what network setup did (funding, trustlines, SBX issuance). */
  setupSteps: string[];
  /** Listen on config.host:config.port. Returns the base URL. */
  listen(): Promise<string>;
  close(): Promise<void>;
}

export function sbxInfo(issuer: string, passphrase: string): SbxInfo {
  const asset = new Asset('SBX', issuer);
  return {
    code: 'SBX',
    issuer,
    asset,
    id: `stellar:SBX:${issuer}`,
    contractId: asset.contractId(passphrase),
  };
}

export async function createSandbox(opts: SandboxOptions = {}): Promise<Sandbox> {
  const config = loadConfig(opts);
  const store: Store = createStore(config.databaseUrl);
  await store.init();
  const keys = opts.keys ?? loadOrCreateKeys(config.dataDir, config.secrets).keys;
  const sbx = sbxInfo(keys.issuer.publicKey(), config.networkPassphrase);
  const chain: Chain =
    opts.chain ??
    (config.mode === 'offline'
      ? new OfflineChain()
      : new TestnetChain({
          horizonUrl: config.horizonUrl,
          rpcUrl: config.rpcUrl,
          passphrase: config.networkPassphrase,
          sbx: sbx.asset,
        }));
  if (chain instanceof TestnetChain && !opts.skipSetup) await chain.verifyNetwork();

  const settlement: Settlement =
    opts.settlement ??
    (config.mode === 'offline'
      ? new OfflineSettlement()
      : new TestnetSettlement({
          rpcUrl: config.rpcUrl,
          passphrase: config.networkPassphrase,
          friendbotUrl: config.friendbotUrl,
          signing: keys.signing,
          issuer: keys.issuer,
          distribution: keys.distribution,
          sbx: sbx.asset,
          sbxContractId: sbx.contractId,
          store,
          ...(config.webAuthContractId ? { webAuthContractId: config.webAuthContractId } : {}),
          ...(findWasm('anchor_sandbox_web_auth')
            ? { webAuthWasm: findWasm('anchor_sandbox_web_auth')! }
            : {}),
        }));
  const sep45Verifier =
    opts.sep45Verifier ??
    (config.mode === 'testnet'
      ? new RpcSep45Verifier({
          rpcUrl: config.rpcUrl,
          source: keys.signing.publicKey(),
          passphrase: config.networkPassphrase,
        })
      : undefined);

  const ctx = {
    config,
    store,
    keys,
    chain,
    sessions: new Sessions(store, {
      hosted: config.hosted,
      defaults: { scenario: config.defaultScenario, timeScale: config.timeScale },
    }),
    recorder: new Recorder(store),
    jwt: new Jwt(config.jwtSecret),
    sbx,
    webAuthContractId: config.webAuthContractId ?? '',
    settlement,
    ...(sep45Verifier ? { sep45Verifier } : {}),
  } as Ctx;
  ctx.processor = new Processor(ctx, settlement);

  const setup = opts.skipSetup ? { steps: [] } : await settlement.setup();
  const setupSteps = setup.steps;
  if (config.mode === 'testnet' && !opts.skipSetup)
    ctx.webAuthContractId = setup.webAuthContractId ?? '';
  await ctx.processor.start();
  const { app, extras } = await buildApp(ctx);

  let purge: NodeJS.Timeout | undefined;
  if (config.hosted) {
    const ttl = config.limits.sessionTtlHours * 3600_000;
    // A failed purge (for example a database blip) is logged and retried at the next tick
    // rather than crashing the hosted demo.
    purge = setInterval(() => {
      ctx.sessions
        .purge(ttl)
        .catch((e: Error) => console.error(`session purge failed, will retry: ${e.message}`));
    }, 10 * 60_000);
    purge.unref();
    await ctx.sessions.purge(ttl);
  }

  return {
    config,
    ctx,
    app,
    extras,
    setupSteps,
    async listen() {
      await app.listen({ host: config.host, port: config.port });
      const addr = app.server.address();
      const port = typeof addr === 'object' && addr ? addr.port : config.port;
      // Port 0 means "any free port": derived URLs only become known now.
      if (config.port === 0) {
        if (config.publicUrl === 'http://localhost:0')
          config.publicUrl = `http://localhost:${port}`;
        if (config.homeDomain === 'localhost:0') config.homeDomain = `localhost:${port}`;
      }
      return `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${port}`;
    },
    async close() {
      if (purge) clearInterval(purge);
      await ctx.processor.stop();
      await app.close();
      await store.close();
    },
  };
}
