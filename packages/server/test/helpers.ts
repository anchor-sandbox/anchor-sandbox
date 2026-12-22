import {
  Keypair,
  Networks,
  StrKey,
  buildAuthorizationEntryPreimage,
  hash,
  type xdr,
} from '@stellar/stellar-sdk';
import {
  TestWallet,
  bytesOf,
  entryAddress,
  verifyAccountEntry,
  type TestWalletOptions,
} from '@anchor-sandbox/test-wallet';
import type { Sep45Verifier } from '../src/sep45.ts';
import type { FastifyInstance } from 'fastify';
import { createSandbox, type Sandbox, type SandboxOptions } from '../src/index.ts';
import type { AccountInfo, Chain } from '../src/chain/types.ts';
import { OfflineChain } from '../src/chain/offline.ts';

export const HOME = 'localhost:8000';

/** A fetch that sends requests straight into the Fastify app (no sockets). */
export function injectFetch(app: FastifyInstance, ip = '127.0.0.1'): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    const res = await app.inject({
      method: (init?.method ?? 'GET') as 'GET',
      url: url.pathname + url.search,
      headers,
      remoteAddress: ip,
      ...(init?.body !== undefined && init?.body !== null ? { payload: init.body as string } : {}),
    });
    const outHeaders = new Headers();
    for (const [k, v] of Object.entries(res.headers))
      if (v !== undefined) outHeaders.set(k, Array.isArray(v) ? v.join(', ') : String(v));
    const noBody = res.statusCode === 204 || res.statusCode === 304;
    return new Response(noBody ? null : res.body, { status: res.statusCode, headers: outHeaders });
  }) as typeof fetch;
}

/** A chain whose accounts are scripted by the test. */
export class FakeChain extends OfflineChain implements Chain {
  accounts = new Map<string, AccountInfo>();
  override async getAccount(account: string): Promise<AccountInfo> {
    return this.accounts.get(account) ?? { exists: false };
  }
}

export async function offlineSandbox(opts: SandboxOptions = {}): Promise<Sandbox> {
  return createSandbox({
    mode: 'offline',
    databaseUrl: ':memory:',
    publicUrl: `http://${HOME}`,
    jwtSecret: 'test-secret-test-secret-test-secret',
    keys: { signing: Keypair.random(), issuer: Keypair.random(), distribution: Keypair.random() },
    logLevel: 'silent',
    dataDir: '/nonexistent-anchor-sandbox-test',
    ...opts,
  });
}

export function wallet(sb: Sandbox, opts: Partial<TestWalletOptions> = {}): TestWallet {
  return new TestWallet({
    homeDomain: HOME,
    signer: opts.signer ?? Keypair.random(),
    fetch: injectFetch(sb.app),
    pollIntervalMs: 50,
    ...opts,
  });
}

export async function json(
  sb: Sandbox,
  method: string,
  url: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const res = await sb.app.inject({
    method: method as 'GET',
    url,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    ...(body !== undefined ? { payload: JSON.stringify(body) } : {}),
  });
  let parsed: unknown;
  try {
    parsed = JSON.parse(res.body);
  } catch {
    parsed = res.body;
  }
  return {
    status: res.statusCode,
    body: parsed as Record<string, unknown> & Record<string, any>,
    headers: res.headers,
  };
}

/**
 * Stands in for RPC simulation in unit tests: enforces what the web auth contract and the
 * test contract account enforce on chain (every required address signed, unexpired, by the
 * right key). The real RpcSep45Verifier is exercised by the testnet suite.
 */
export class LocalSep45Verifier implements Sep45Verifier {
  ledger = 1000;
  /** Contract account → owner key, like the test-account contract's constructor argument. */
  owners = new Map<string, string>();

  async latestLedger(): Promise<number> {
    return this.ledger;
  }

  async verify(input: {
    contractId: string;
    args: Record<string, string>;
    entries: xdr.SorobanAuthorizationEntry[];
  }) {
    const required = [
      input.args.account,
      input.args.web_auth_domain_account,
      input.args.client_domain_account,
    ].filter((x): x is string => Boolean(x));
    for (const address of required) {
      const e = input.entries.find((x) => entryAddress(x) === address);
      if (!e) return { ok: false as const, reason: `no authorization for ${address}` };
      const creds = e.credentials.value as xdr.SorobanAddressCredentials;
      if (creds.signatureExpirationLedger < this.ledger)
        return { ok: false as const, reason: `signature of ${address} expired` };
      if (address.startsWith('G')) {
        if (!verifyAccountEntry(e, address, Networks.TESTNET))
          return { ok: false as const, reason: `bad signature for ${address}` };
        continue;
      }
      const owner = this.owners.get(address);
      const sig = creds.signature;
      if (!owner || sig.type !== 'scvMap' || !sig.value)
        return { ok: false as const, reason: `missing signature for ${address}` };
      const m = Object.fromEntries(
        sig.value.map((x) => [String(x.key.value), Buffer.from(bytesOf(x.val.value))]),
      );
      const payload = hash(
        Buffer.from(
          buildAuthorizationEntryPreimage(
            e,
            creds.signatureExpirationLedger,
            Networks.TESTNET,
          ).toXdr('raw'),
        ),
      );
      if (
        !m.public_key ||
        StrKey.encodeEd25519PublicKey(m.public_key) !== owner ||
        !Keypair.fromPublicKey(owner).verify(payload, m.signature!)
      ) {
        return { ok: false as const, reason: `contract account ${address} rejected the signature` };
      }
    }
    return { ok: true as const };
  }
}
