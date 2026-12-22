import {
  Keypair,
  Networks,
  WebAuth,
  encodeMuxedAccount,
  encodeMuxedAccountToAddress,
} from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import {
  ChallengeRefused,
  OfflinePaymentSender,
  checkSep10Challenge,
  isMistake,
  MISTAKES,
} from '../src/index.ts';

const server = Keypair.random();
const client = Keypair.random();
const HOME = 'anchor.example';

function challenge(opts: { passphrase?: string; home?: string; signer?: Keypair } = {}) {
  return WebAuth.buildChallengeTx(
    opts.signer ?? server,
    client.publicKey(),
    opts.home ?? HOME,
    300,
    opts.passphrase ?? Networks.TESTNET,
    HOME,
  );
}

function check(xdr: string, extra: Partial<Parameters<typeof checkSep10Challenge>[0]> = {}) {
  return checkSep10Challenge({
    xdr,
    walletPassphrase: Networks.TESTNET,
    serverSigningKey: server.publicKey(),
    account: client.publicKey(),
    homeDomain: HOME,
    webAuthDomain: HOME,
    mistakes: new Set(),
    ...extra,
  });
}

function refusal(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof ChallengeRefused) return e.check;
    throw e;
  }
  return 'accepted';
}

describe('checkSep10Challenge', () => {
  it('accepts a valid challenge', () => {
    expect(check(challenge()).tx.sequence).toBe('0');
  });

  it('refuses each kind of bad challenge, unless the matching mistake is switched on', () => {
    expect(refusal(() => check(challenge({ signer: Keypair.random() })))).toBe('source');
    expect(refusal(() => check(challenge({ home: 'evil.example' })))).toBe('home_domain');
    expect(
      refusal(() =>
        check(challenge({ home: 'evil.example' }), {
          mistakes: new Set(['skip_home_domain_check']),
        }),
      ),
    ).toBe('accepted');
    expect(
      refusal(() =>
        check(challenge({ passphrase: Networks.PUBLIC }), { serverPassphrase: Networks.PUBLIC }),
      ),
    ).toBe('network');
    expect(refusal(() => check(challenge(), { account: Keypair.random().publicKey() }))).toBe(
      'account',
    );
  });

  it('maps every mistake to one rule', () => {
    expect(Object.keys(MISTAKES).length).toBeGreaterThanOrEqual(17);
    expect(isMistake('pay_twice')).toBe(true);
    expect(isMistake('nonsense')).toBe(false);
  });
});

describe('OfflinePaymentSender', () => {
  it('sends the muxed id for M destinations and the memo otherwise', async () => {
    const bodies: Array<Record<string, string>> = [];
    const fake = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string));
      return new Response(JSON.stringify({ hash: 'simulated-1' }), { status: 200 });
    }) as unknown as typeof fetch;
    const s = new OfflinePaymentSender({
      baseUrl: 'http://x',
      from: client.publicKey(),
      fetch: fake,
    });
    const m = encodeMuxedAccountToAddress(encodeMuxedAccount(server.publicKey(), '42'));
    await s.pay({ to: m, amount: '1' });
    await s.pay({ to: server.publicKey(), amount: '2', memo: '7', memoType: 'id' });
    expect(bodies).toEqual([
      { from: client.publicKey(), amount: '1', muxed_id: '42' },
      { from: client.publicKey(), amount: '2', memo: '7', memo_type: 'id' },
    ]);
  });
});
