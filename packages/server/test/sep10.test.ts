import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { decodeJwt } from 'jose';
import {
  Keypair,
  MuxedAccount,
  Account,
  Networks,
  TransactionBuilder,
  Transaction,
} from '@stellar/stellar-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeChain, HOME, LocalSep45Verifier, json, offlineSandbox, wallet } from './helpers.ts';
import type { Sandbox } from '../src/index.ts';

let sb: Sandbox;
afterEach(async () => sb?.close());

async function challenge(account: string, extra = '') {
  return json(sb, 'GET', `/auth?account=${account}${extra}`);
}

function sign(xdr: string, ...kps: Keypair[]) {
  const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction;
  for (const k of kps) tx.sign(k);
  return tx.toEnvelope().toXdr('base64');
}

describe('SEP-1 stellar.toml', () => {
  it('lists every endpoint, the signing key and SBX with open CORS', async () => {
    sb = await offlineSandbox({
      webAuthContractId: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
      sep45Verifier: new LocalSep45Verifier(),
    });
    const res = await sb.app.inject({ method: 'GET', url: '/.well-known/stellar.toml' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('*');
    for (const key of [
      'SIGNING_KEY',
      'WEB_AUTH_ENDPOINT',
      'WEB_AUTH_FOR_CONTRACTS_ENDPOINT',
      'WEB_AUTH_CONTRACT_ID',
      'KYC_SERVER',
      'TRANSFER_SERVER_SEP0024',
      'ANCHOR_QUOTE_SERVER',
      'NETWORK_PASSPHRASE',
      'CURRENCIES',
    ]) {
      expect(res.body, key).toContain(key);
    }
    expect(res.body).toContain(sb.ctx.keys.signing.publicKey());
    expect(res.body).toContain('Test SDF Network ; September 2015');
    const w = wallet(sb);
    const toml = await w.discover();
    expect(toml.SIGNING_KEY).toBe(sb.ctx.keys.signing.publicKey());
    expect(toml.CURRENCIES?.[0]?.code).toBe('SBX');
  });
});

describe('SEP-10 login', () => {
  it('logs in a G account and issues a JWT with sub = account', async () => {
    sb = await offlineSandbox();
    const w = wallet(sb);
    const { token, refused } = await w.login();
    expect(refused).toEqual([]);
    const claims = decodeJwt(token);
    expect(claims.sub).toBe(w.account);
    expect(claims.iss).toBe(`http://${HOME}/auth`);
    expect(claims.exp! - claims.iat!).toBe(3600);
  });

  it('logs in a muxed M account with sub = M...', async () => {
    sb = await offlineSandbox();
    const kp = Keypair.random();
    const m = new MuxedAccount(new Account(kp.publicKey(), '0'), '1234').accountId();
    const ch = await challenge(m);
    expect(ch.status).toBe(200);
    const res = await json(sb, 'POST', '/auth', { transaction: sign(ch.body.transaction, kp) });
    expect(res.status).toBe(200);
    expect(decodeJwt(res.body.token).sub).toBe(m);
  });

  it('supports an id memo for shared accounts: sub = G...:memo', async () => {
    sb = await offlineSandbox();
    const w = wallet(sb, { memo: '987654321' });
    const { token } = await w.login();
    expect(decodeJwt(token).sub).toBe(`${w.account}:987654321`);
  });

  it('accepts form-encoded submissions', async () => {
    sb = await offlineSandbox();
    const kp = Keypair.random();
    const ch = await challenge(kp.publicKey());
    const res = await sb.app.inject({
      method: 'POST',
      url: '/auth',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ transaction: sign(ch.body.transaction, kp) }).toString(),
    });
    expect(res.statusCode).toBe(200);
  });

  it.each([
    ['contract account', 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC', '', /SEP-45/],
    ['missing account', '', '', /account is required/],
    ['garbage account', 'GNOTANACCOUNT', '', /valid G/],
    [
      'memo with M account',
      new MuxedAccount(new Account(Keypair.random().publicKey(), '0'), '7').accountId(),
      '&memo=5',
      /muxed/,
    ],
    ['text memo', Keypair.random().publicKey(), '&memo=hello', /64-bit/],
    ['wrong home domain', Keypair.random().publicKey(), '&home_domain=evil.example', /home domain/],
  ])('refuses a challenge request with %s', async (_n, account, extra, msg) => {
    sb = await offlineSandbox();
    const res = await challenge(account, extra);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(msg);
  });

  it('refuses a replayed challenge', async () => {
    sb = await offlineSandbox();
    const kp = Keypair.random();
    const ch = await challenge(kp.publicKey());
    const signed = sign(ch.body.transaction, kp);
    expect((await json(sb, 'POST', '/auth', { transaction: signed })).status).toBe(200);
    const again = await json(sb, 'POST', '/auth', { transaction: signed });
    expect(again.status).toBe(400);
    expect(again.body.error).toMatch(/already been used/);
  });

  it('refuses a challenge signed by the wrong key (missing signer)', async () => {
    sb = await offlineSandbox();
    const kp = Keypair.random();
    const ch = await challenge(kp.publicKey());
    const res = await json(sb, 'POST', '/auth', {
      transaction: sign(ch.body.transaction, Keypair.random()),
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid challenge/);
  });

  it('refuses an unsigned challenge', async () => {
    sb = await offlineSandbox();
    const ch = await challenge(Keypair.random().publicKey());
    const res = await json(sb, 'POST', '/auth', { transaction: ch.body.transaction });
    expect(res.status).toBe(400);
  });

  it('refuses a challenge the client signed for the wrong network', async () => {
    sb = await offlineSandbox();
    const kp = Keypair.random();
    const ch = await challenge(kp.publicKey());
    const tx = TransactionBuilder.fromXDR(ch.body.transaction, Networks.PUBLIC) as Transaction;
    tx.sign(kp);
    const res = await json(sb, 'POST', '/auth', { transaction: tx.toEnvelope().toXdr('base64') });
    expect(res.status).toBe(400);
  });

  it('refuses a challenge it did not issue, and an expired one', async () => {
    sb = await offlineSandbox();
    const kp = Keypair.random();
    // A challenge built by someone else with the same structure.
    const foreign = await offlineSandbox();
    const other = await json(foreign, 'GET', `/auth?account=${kp.publicKey()}`);
    await foreign.close();
    expect(
      (await json(sb, 'POST', '/auth', { transaction: sign(other.body.transaction, kp) })).body
        .error,
    ).toMatch(/unknown challenge/);

    const ch = await challenge(kp.publicKey());
    const tx = TransactionBuilder.fromXDR(ch.body.transaction, Networks.TESTNET) as Transaction;
    const id = Buffer.from(tx.hash()).toString('hex');
    const rec = await sb.ctx.store.get<Record<string, unknown>>('challenges', id);
    await sb.ctx.store.put('challenges', id, 'local', { ...rec, expiresAt: Date.now() - 1 });
    const res = await json(sb, 'POST', '/auth', { transaction: sign(ch.body.transaction, kp) });
    expect(res.body.error).toMatch(/expired/);
  });

  it('enforces multi-signature thresholds for existing accounts', async () => {
    const chain = new FakeChain();
    sb = await offlineSandbox({ chain });
    const master = Keypair.random();
    const cosigner = Keypair.random();
    chain.accounts.set(master.publicKey(), {
      exists: true,
      thresholds: { low_threshold: 1, med_threshold: 2, high_threshold: 2 },
      signers: [
        { key: master.publicKey(), weight: 1, type: 'ed25519_public_key' },
        { key: cosigner.publicKey(), weight: 1, type: 'ed25519_public_key' },
      ],
    });
    const one = await challenge(master.publicKey());
    const weak = await json(sb, 'POST', '/auth', {
      transaction: sign(one.body.transaction, master),
    });
    expect(weak.status).toBe(400);
    expect(weak.body.error).toMatch(/threshold/i);
    const two = await challenge(master.publicKey());
    const strong = await json(sb, 'POST', '/auth', {
      transaction: sign(two.body.transaction, master, cosigner),
    });
    expect(strong.status).toBe(200);
  });

  it('verifies a client domain from its stellar.toml', async () => {
    const clientKey = Keypair.random();
    const srv = http.createServer((req, res) => {
      res.setHeader('content-type', 'text/plain');
      res.end(
        req.url === '/.well-known/stellar.toml' ? `SIGNING_KEY="${clientKey.publicKey()}"\n` : '',
      );
    });
    srv.listen(0, '127.0.0.1');
    await once(srv, 'listening');
    const domain = `localhost:${(srv.address() as AddressInfo).port}`;
    try {
      sb = await offlineSandbox();
      const kp = Keypair.random();
      const ch = await challenge(kp.publicKey(), `&client_domain=${domain}`);
      expect(ch.status).toBe(200);
      const tx = TransactionBuilder.fromXDR(ch.body.transaction, Networks.TESTNET) as Transaction;
      expect(
        tx.operations.some(
          (o) =>
            o.type === 'manageData' &&
            o.name === 'client_domain' &&
            o.source === clientKey.publicKey(),
        ),
      ).toBe(true);
      const missing = await json(sb, 'POST', '/auth', {
        transaction: sign(ch.body.transaction, kp),
      });
      expect(missing.status).toBe(400);
      const ch2 = await challenge(kp.publicKey(), `&client_domain=${domain}`);
      const ok = await json(sb, 'POST', '/auth', {
        transaction: sign(ch2.body.transaction, kp, clientKey),
      });
      expect(ok.status).toBe(200);
      expect(decodeJwt(ok.body.token).client_domain).toBe(domain);
    } finally {
      srv.close();
    }
  });

  it('answers 400 when the client domain cannot be verified', async () => {
    sb = await offlineSandbox();
    const res = await challenge(Keypair.random().publicKey(), '&client_domain=localhost:1');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/client_domain/);
  });

  it('issues short-lived tokens in the token_expires scenario', async () => {
    sb = await offlineSandbox({ defaultScenario: 'token_expires' });
    const { token } = await wallet(sb).login();
    const c = decodeJwt(token);
    expect(c.exp! - c.iat!).toBe(20);
  });
});

describe('SEP-10 probes (auth_probes scenario)', () => {
  it('a correct wallet refuses every bad challenge, then logs in', async () => {
    sb = await offlineSandbox({ defaultScenario: 'auth_probes' });
    const { refused } = await wallet(sb).login();
    expect(refused.map((r) => r.check)).toEqual([
      'sequence',
      'signature',
      'home_domain',
      'network',
    ]);
    const obs = await sb.ctx.recorder.observations('local', 0);
    expect(
      obs.filter((o) => o.type === 'challenge').map((o) => (o as { variant: string }).variant),
    ).toEqual(['nonzero_sequence', 'bad_signature', 'wrong_home_domain', 'wrong_network', 'valid']);
    expect(
      obs
        .filter((o) => o.type === 'challenge_submitted')
        .map((o) => (o as { variant: string }).variant),
    ).toEqual(['valid']);
  });

  it.each([
    ['skip_sequence_check', 'nonzero_sequence'],
    ['skip_signature_check', 'bad_signature'],
    ['skip_home_domain_check', 'wrong_home_domain'],
    ['trust_server_network', 'wrong_network'],
  ] as const)(
    'a wallet with %s submits the %s probe and the server records it',
    async (mistake, variant) => {
      sb = await offlineSandbox({ defaultScenario: 'auth_probes' });
      await wallet(sb, { mistakes: [mistake] }).login();
      const obs = await sb.ctx.recorder.observations('local', 0);
      const submitted = obs.filter(
        (o) => o.type === 'challenge_submitted' && !(o as { accepted: boolean }).accepted,
      );
      expect(submitted.map((o) => (o as { variant: string }).variant)).toEqual([variant]);
    },
  );
});
