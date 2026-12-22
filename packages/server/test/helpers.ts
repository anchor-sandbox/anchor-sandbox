import { Keypair } from '@stellar/stellar-sdk';
import { TestWallet, type TestWalletOptions } from '@anchor-sandbox/test-wallet';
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
