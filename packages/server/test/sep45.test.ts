import { Keypair, StrKey, Networks, xdr } from '@stellar/stellar-sdk';
import {
  decodeEntries,
  encodeEntries,
  entryAddress,
  signContractEntries,
  type Mistake,
} from '@anchor-sandbox/test-wallet';
import { decodeJwt } from 'jose';
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { HOME, LocalSep45Verifier, json, offlineSandbox, wallet } from './helpers.ts';
import type { Sandbox } from '../src/index.ts';

const CONTRACT = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
let sb: Sandbox;
let verifier: LocalSep45Verifier;
afterEach(async () => sb?.close());

async function start() {
  verifier = new LocalSep45Verifier();
  sb = await offlineSandbox({ webAuthContractId: CONTRACT, sep45Verifier: verifier });
}

function contractWallet(mistakes: Mistake[] = []) {
  const owner = Keypair.random();
  const account = StrKey.encodeContract(randomBytes(32));
  verifier.owners.set(account, owner.publicKey());
  return {
    owner,
    account,
    w: wallet(sb, {
      signer: owner,
      contractAccount: account,
      mistakes,
      latestLedger: async () => verifier.ledger,
    }),
  };
}

async function challenge(account: string) {
  const r = await json(sb, 'GET', `/auth/contracts?account=${account}&home_domain=${HOME}`);
  expect(r.status).toBe(200);
  return {
    entries: decodeEntries(r.body.authorization_entries),
    passphrase: r.body.network_passphrase as string,
  };
}

const submit = (entries: xdr.SorobanAuthorizationEntry[]) =>
  json(sb, 'POST', '/auth/contracts', { authorization_entries: encodeEntries(entries) });

describe('SEP-45 discovery', () => {
  it('appears in stellar.toml only when it can be verified', async () => {
    sb = await offlineSandbox({ webAuthContractId: CONTRACT });
    expect((await sb.app.inject({ url: '/.well-known/stellar.toml' })).body).not.toContain(
      'WEB_AUTH_FOR_CONTRACTS_ENDPOINT',
    );
    expect((await json(sb, 'GET', `/auth/contracts?account=${CONTRACT}`)).status).toBe(404);
    await sb.close();
    await start();
    const toml = (await sb.app.inject({ url: '/.well-known/stellar.toml' })).body;
    expect(toml).toContain(`WEB_AUTH_FOR_CONTRACTS_ENDPOINT="http://${HOME}/auth/contracts"`);
    expect(toml).toContain(`WEB_AUTH_CONTRACT_ID="${CONTRACT}"`);
  });
});

describe('SEP-45 challenge', () => {
  it('has a signed server entry and an unsigned client entry with identical arguments', async () => {
    await start();
    const { account } = contractWallet();
    const { entries, passphrase } = await challenge(account);
    expect(passphrase).toBe(Networks.TESTNET);
    expect(entries.map(entryAddress).sort()).toEqual(
      [account, sb.ctx.keys.signing.publicKey()].sort(),
    );
    const server = entries.find((e) => entryAddress(e) === sb.ctx.keys.signing.publicKey())!;
    expect((server.credentials.value as xdr.SorobanAddressCredentials).signature.type).toBe(
      'scvVec',
    );
    expect(
      (server.credentials.value as xdr.SorobanAddressCredentials).signatureExpirationLedger,
    ).toBe(1060);
    const fn = entries[0]!.rootInvocation.function.value as xdr.InvokeContractArgs;
    expect(String(fn.functionName)).toBe('web_auth_verify');
  });

  it('validates the request', async () => {
    await start();
    expect((await json(sb, 'GET', '/auth/contracts')).status).toBe(400);
    expect(
      (await json(sb, 'GET', `/auth/contracts?account=${Keypair.random().publicKey()}`)).body.error,
    ).toMatch(/contract address/);
    expect(
      (await json(sb, 'GET', `/auth/contracts?account=${CONTRACT}&home_domain=evil.example`))
        .status,
    ).toBe(400);
  });
});

describe('SEP-45 token', () => {
  it('logs a contract account in and issues a JWT with the C... subject', async () => {
    await start();
    const { account, w } = contractWallet();
    const r = await w.login();
    expect(r.refused).toEqual([]);
    const claims = decodeJwt(r.token);
    expect(claims.sub).toBe(account);
    expect(claims.iss).toBe(`http://${HOME}/auth/contracts`);
    // The token works on SEP-24.
    const s = await w.start('deposit', { amount: '5' });
    expect((await w.getTransaction(s.id)).to).toBe(account);
  });

  it('accepts V2 (CAP-71) address credentials as well as the legacy form', async () => {
    await start();
    const { account, owner } = contractWallet();
    const { entries } = await challenge(account);
    const v2 = entries.map((e) =>
      entryAddress(e) === account
        ? new xdr.SorobanAuthorizationEntry({
            credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(
              e.credentials.value as xdr.SorobanAddressCredentials,
            ),
            rootInvocation: e.rootInvocation,
          })
        : e,
    );
    const signed = await signContractEntries(v2, account, owner, 1010, Networks.TESTNET);
    expect(signed.find((e) => entryAddress(e) === account)!.credentials.type).toBe(
      'sorobanCredentialsAddressV2',
    );
    expect((await submit(signed)).status).toBe(200);
  });

  it('refuses a replayed nonce', async () => {
    await start();
    const { account, owner } = contractWallet();
    const { entries } = await challenge(account);
    const signed = await signContractEntries(entries, account, owner, 1010, Networks.TESTNET);
    expect((await submit(signed)).status).toBe(200);
    const again = await submit(signed);
    expect(again.status).toBe(400);
    expect(again.body.error).toMatch(/already been used/);
  });

  it('refuses a missing client signature, the wrong signer and the wrong network', async () => {
    await start();
    const { account, owner } = contractWallet();
    let c = await challenge(account);
    expect((await submit(c.entries)).body.error).toMatch(/missing signature/);
    c = await challenge(account);
    expect(
      (
        await submit(
          await signContractEntries(c.entries, account, Keypair.random(), 1010, Networks.TESTNET),
        )
      ).body.error,
    ).toMatch(/rejected the signature/);
    c = await challenge(account);
    expect(
      (await submit(await signContractEntries(c.entries, account, owner, 1010, Networks.PUBLIC)))
        .body.error,
    ).toMatch(/rejected the signature/);
  });

  it('refuses an expired client entry and one valid for too long', async () => {
    await start();
    const { account, owner } = contractWallet();
    let c = await challenge(account);
    expect(
      (await submit(await signContractEntries(c.entries, account, owner, 999, Networks.TESTNET)))
        .body.error,
    ).toMatch(/expired at ledger 999/);
    c = await challenge(account);
    expect(
      (
        await submit(
          await signContractEntries(c.entries, account, owner, 1000 + 20_000, Networks.TESTNET),
        )
      ).body.error,
    ).toMatch(/more than a day/);
  });

  it('refuses tampered entries: changed arguments, server entry, wrong home domain, missing client entry', async () => {
    await start();
    const { account, owner } = contractWallet();
    let c = await challenge(account);
    const server = c.entries.find((e) => entryAddress(e) === sb.ctx.keys.signing.publicKey())!;
    expect((await submit([server])).body.error).toMatch(/no entry for the client/);

    c = await challenge(account);
    const signed = await signContractEntries(c.entries, account, owner, 1010, Networks.TESTNET);
    // Re-sign the server entry's credentials with a different expiration: no longer the issued entry.
    const tampered = signed.map((e) => {
      if (entryAddress(e) !== sb.ctx.keys.signing.publicKey()) return e;
      const cr = e.credentials.value as xdr.SorobanAddressCredentials;
      return new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
          new xdr.SorobanAddressCredentials({
            address: cr.address,
            nonce: cr.nonce,
            signatureExpirationLedger: cr.signatureExpirationLedger + 1,
            signature: cr.signature,
          }),
        ),
        rootInvocation: e.rootInvocation,
      });
    });
    expect((await submit(tampered)).body.error).toMatch(/server entry is missing or was changed/);
    expect(
      (await json(sb, 'POST', '/auth/contracts', { authorization_entries: 'not xdr' })).status,
    ).toBe(400);
    expect((await json(sb, 'POST', '/auth/contracts', {})).status).toBe(400);
  });
});

describe('SEP-45 probes', () => {
  it('a correct wallet refuses every probe and then logs in', async () => {
    await start();
    await json(sb, 'PUT', '/control/scenario', { scenario: 'auth_probes' });
    const { w } = contractWallet();
    const r = await w.login();
    expect(r.refused.map((x) => x.check)).toEqual(['contract', 'signature', 'network']);
  });

  it.each([
    ['skip_contract_check', 'wrong_contract'],
    ['skip_sep45_signature_check', 'bad_signature'],
    ['trust_server_network_sep45', 'wrong_network'],
  ] as const)('a wallet with %s submits the %s probe', async (mistake, variant) => {
    await start();
    await json(sb, 'PUT', '/control/scenario', { scenario: 'auth_probes' });
    const { w } = contractWallet([mistake]);
    await w.login();
    const events = (await json(sb, 'GET', '/control/events?kinds=obs&limit=500')).body.events.map(
      (e: { data: Record<string, unknown> }) => e.data,
    );
    const submitted = events.filter(
      (o: Record<string, unknown>) => o.type === 'challenge_submitted' && o.sep === '45',
    );
    expect(
      submitted
        .filter((o: Record<string, unknown>) => o.variant !== 'valid')
        .map((o: Record<string, unknown>) => o.variant),
    ).toEqual([variant]);
  });
});
