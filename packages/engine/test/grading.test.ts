import { describe, expect, it } from 'vitest';
import { PROBE_GRACE_MS, RULES, grade, type RuleStatus } from '../src/grading.ts';
import type { Observation, PaymentObservation, RequestObservation } from '../src/observations.ts';

const T0 = 1_800_000_000_000;
const ACC = 'GABC';
const req = (
  at: number,
  route: string,
  extra: Partial<RequestObservation> = {},
): RequestObservation => ({
  type: 'request',
  at: T0 + at,
  method: 'GET',
  route,
  status: 200,
  client: ACC,
  ...extra,
});
const pay = (at: number, extra: Partial<PaymentObservation> = {}): PaymentObservation => ({
  type: 'payment',
  at: T0 + at,
  from: ACC,
  to: 'GANCHOR',
  amount: '10',
  matched: true,
  hash: `h${at}`,
  simulated: true,
  txId: 'tx1',
  statusAtReceipt: 'pending_user_transfer_start',
  expected: { to: 'GANCHOR', memo: '1', memoType: 'id', amount: '10' },
  ...extra,
});

function status(ruleId: string, obs: Observation[], now = T0 + 60_000): RuleStatus {
  const [r] = grade({ observations: obs, now }, [ruleId]);
  return r!.status;
}

describe('grading rules', () => {
  it('every rule has a unique id and a standard link', () => {
    expect(new Set(RULES.map((r) => r.id)).size).toBe(RULES.length);
    for (const r of RULES) expect(r.standard.url).toMatch(/^https:\/\//);
  });

  it('with no observations nothing passes or fails', () => {
    for (const r of grade({ observations: [], now: T0 })) {
      expect(['not_tested', 'not_observable']).toContain(r.status);
    }
  });

  it('sep1.discovery', () => {
    expect(status('sep1.discovery', [req(0, '/.well-known/stellar.toml'), req(10, '/auth')])).toBe(
      'pass',
    );
    expect(status('sep1.discovery', [req(10, '/auth')])).toBe('fail');
    expect(status('sep1.discovery', [])).toBe('not_tested');
  });

  const probes: Array<[string, '10' | '45', string]> = [
    ['sep10.refuses_nonzero_sequence', '10', 'nonzero_sequence'],
    ['sep10.verifies_server_signature', '10', 'bad_signature'],
    ['sep10.verifies_home_domain', '10', 'wrong_home_domain'],
    ['sep10.refuses_wrong_network', '10', 'wrong_network'],
    ['sep45.verifies_contract', '45', 'wrong_contract'],
    ['sep45.verifies_server_signature', '45', 'bad_signature'],
    ['sep45.refuses_wrong_network', '45', 'wrong_network'],
  ];
  it.each(probes)('%s', (id, sep, variant) => {
    const challenge = {
      type: 'challenge',
      at: T0,
      sep,
      account: ACC,
      challengeId: 'c1',
      variant,
    } as Observation;
    const submitted = {
      type: 'challenge_submitted',
      at: T0 + 100,
      sep,
      account: ACC,
      challengeId: 'c1',
      variant,
      accepted: false,
    } as Observation;
    expect(status(id, [challenge])).toBe('pass');
    expect(status(id, [challenge, submitted])).toBe('fail');
    expect(status(id, [challenge], T0 + PROBE_GRACE_MS - 1)).toBe('not_tested');
    expect(status(id, [])).toBe('not_tested');
    // A probe of a different SEP does not count.
    const other = { ...challenge, sep: sep === '10' ? '45' : '10' } as Observation;
    expect(status(id, [other])).toBe('not_tested');
  });

  it('auth.renews_expired_token', () => {
    const expired = req(0, '/sep24/transaction', { status: 403, expiredToken: true });
    expect(
      status('auth.renews_expired_token', [
        expired,
        req(100, '/auth'),
        req(200, '/sep24/transaction'),
      ]),
    ).toBe('pass');
    expect(
      status('auth.renews_expired_token', [
        expired,
        req(100, '/sep24/transaction', { status: 403, expiredToken: true }),
        req(200, '/sep24/transaction', { status: 403, expiredToken: true }),
      ]),
    ).toBe('fail');
    expect(status('auth.renews_expired_token', [expired])).toBe('not_tested');
    expect(status('auth.renews_expired_token', [req(0, '/sep24/transaction')])).toBe('not_tested');
  });

  it('sep24.checks_info', () => {
    const start = req(100, '/sep24/transactions/deposit/interactive', { method: 'POST' });
    expect(status('sep24.checks_info', [req(0, '/sep24/info'), start])).toBe('pass');
    expect(status('sep24.checks_info', [start])).toBe('fail');
    expect(status('sep24.checks_info', [])).toBe('not_tested');
  });

  it('sep24.withdraw_waits_for_transfer_start', () => {
    expect(status('sep24.withdraw_waits_for_transfer_start', [pay(0)])).toBe('pass');
    expect(
      status('sep24.withdraw_waits_for_transfer_start', [
        pay(0, { statusAtReceipt: 'incomplete' }),
      ]),
    ).toBe('fail');
    expect(status('sep24.withdraw_waits_for_transfer_start', [])).toBe('not_tested');
  });

  it('sep24.withdraw_exact_memo_and_account', () => {
    expect(status('sep24.withdraw_exact_memo_and_account', [pay(0)])).toBe('pass');
    const wrong = pay(0, { matched: false, txId: undefined, memo: '999', candidateTxIds: ['tx1'] });
    expect(status('sep24.withdraw_exact_memo_and_account', [wrong])).toBe('fail');
    // A stray payment from an account with no open withdrawal is not the wallet's fault.
    expect(
      status('sep24.withdraw_exact_memo_and_account', [
        pay(0, { matched: false, txId: undefined, candidateTxIds: [] }),
      ]),
    ).toBe('not_tested');
  });

  it('sep24.withdraw_exact_amount', () => {
    expect(status('sep24.withdraw_exact_amount', [pay(0, { amount: '10.0000000' })])).toBe('pass');
    expect(status('sep24.withdraw_exact_amount', [pay(0, { amount: '9.99' })])).toBe('fail');
    expect(status('sep24.withdraw_exact_amount', [])).toBe('not_tested');
    // An early payment has no amount_in yet: only the transfer-start rule judges it.
    expect(
      status('sep24.withdraw_exact_amount', [
        pay(0, { amount: '10', statusAtReceipt: 'incomplete', expected: { to: 'G', amount: '' } }),
      ]),
    ).toBe('not_tested');
  });

  it('sep24.single_payment', () => {
    expect(status('sep24.single_payment', [pay(0)])).toBe('pass');
    expect(status('sep24.single_payment', [pay(0), pay(10, { duplicate: true })])).toBe('fail');
    expect(status('sep24.single_payment', [])).toBe('not_tested');
  });

  it('sep24.stops_polling_after_final', () => {
    const final: Observation = {
      type: 'status_change',
      at: T0 + 1000,
      txId: 'tx1',
      kind: 'deposit',
      from: 'pending_stellar',
      to: 'completed',
    };
    const polls = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        req(2000 + i * 2000, '/sep24/transaction', { txId: 'tx1' }),
      );
    expect(status('sep24.stops_polling_after_final', [final, ...polls(1)])).toBe('pass');
    expect(status('sep24.stops_polling_after_final', [final, ...polls(5)])).toBe('fail');
    expect(status('sep24.stops_polling_after_final', [])).toBe('not_tested');
  });

  it('sep24.polling_interval', () => {
    const steady = [0, 2000, 4000, 6000].map((t) => req(t, '/sep24/transaction', { txId: 'tx1' }));
    const tight = [0, 50, 100, 150, 200].map((t) => req(t, '/sep24/transaction', { txId: 'tx1' }));
    expect(status('sep24.polling_interval', steady)).toBe('pass');
    expect(status('sep24.polling_interval', tight)).toBe('fail');
    expect(status('sep24.polling_interval', steady.slice(0, 2))).toBe('not_tested');
  });

  it('http.honours_retry_after', () => {
    const limited = req(0, '/sep24/info', { status: 429, retryAfterSeconds: 5 });
    expect(status('http.honours_retry_after', [limited, req(5000, '/sep24/info')])).toBe('pass');
    expect(status('http.honours_retry_after', [limited, req(200, '/sep24/info')])).toBe('fail');
    expect(status('http.honours_retry_after', [limited])).toBe('not_tested');
    // Another client's request does not count.
    expect(
      status('http.honours_retry_after', [limited, req(100, '/sep24/info', { client: 'other' })]),
    ).toBe('not_tested');
  });

  it('marks what cannot be seen from the server as not observable', () => {
    expect(status('sep24.shows_error_message', [])).toBe('not_observable');
    expect(status('sep24.verifies_callback_signature', [])).toBe('not_observable');
  });
});
