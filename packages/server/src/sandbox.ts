import { Asset } from '@stellar/stellar-sdk';
import type { FastifyInstance } from 'fastify';
import { buildApp, type AppExtras } from './app.ts';
import { OfflineChain } from './chain/offline.ts';
import { TestnetChain } from './chain/testnet.ts';
import type { Chain } from './chain/types.ts';
import { loadConfig, type ConfigInput, type SandboxConfig } from './config.ts';
import type { Ctx, SbxInfo } from './context.ts';
import { Jwt } from './jwt.ts';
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
}

export interface Sandbox {
  config: SandboxConfig;
  ctx: Ctx;
  app: FastifyInstance;
  extras: AppExtras;
  /** Listen on config.host:config.port. Returns the base URL. */
  listen(): Promise<string>;
  close(): Promise<void>;
}

export function sbxInfo(issuer: string, passphrase: string): SbxInfo {
  const asset = new Asset('SBX', issuer);
  return { code: 'SBX', issuer, asset, id: `stellar:SBX:${issuer}`, contractId: asset.contractId(passphrase) };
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
      : new TestnetChain({ horizonUrl: config.horizonUrl, rpcUrl: config.rpcUrl, passphrase: config.networkPassphrase, sbx: sbx.asset }));
  if (chain instanceof TestnetChain && !opts.skipSetup) await chain.verifyNetwork();

  const ctx: Ctx = {
    config,
    store,
    keys,
    chain,
    sessions: new Sessions(store, { hosted: config.hosted, defaults: { scenario: config.defaultScenario, timeScale: config.timeScale } }),
    recorder: new Recorder(store),
    jwt: new Jwt(config.jwtSecret),
    sbx,
    webAuthContractId: config.webAuthContractId ?? '',
  };
  const { app, extras } = await buildApp(ctx);

  return {
    config,
    ctx,
    app,
    extras,
    async listen() {
      await app.listen({ host: config.host, port: config.port });
      const addr = app.server.address();
      const port = typeof addr === 'object' && addr ? addr.port : config.port;
      return `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${port}`;
    },
    async close() {
      await app.close();
      await store.close();
    },
  };
}
