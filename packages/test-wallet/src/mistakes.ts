/**
 * Deliberate bugs the test wallet can switch on. Each one should make exactly one grading
 * rule fail; the test suite checks that.
 */
export const MISTAKES = {
  skip_toml: 'sep1.discovery',
  skip_sequence_check: 'sep10.refuses_nonzero_sequence',
  skip_signature_check: 'sep10.verifies_server_signature',
  skip_home_domain_check: 'sep10.verifies_home_domain',
  trust_server_network: 'sep10.refuses_wrong_network',
  skip_contract_check: 'sep45.verifies_contract',
  skip_sep45_signature_check: 'sep45.verifies_server_signature',
  trust_server_network_sep45: 'sep45.refuses_wrong_network',
  reuse_expired_token: 'auth.renews_expired_token',
  skip_info: 'sep24.checks_info',
  pay_early: 'sep24.withdraw_waits_for_transfer_start',
  wrong_memo: 'sep24.withdraw_exact_memo_and_account',
  wrong_amount: 'sep24.withdraw_exact_amount',
  pay_twice: 'sep24.single_payment',
  poll_after_final: 'sep24.stops_polling_after_final',
  poll_fast: 'sep24.polling_interval',
  ignore_retry_after: 'http.honours_retry_after',
} as const;

export type Mistake = keyof typeof MISTAKES;

export function isMistake(value: string): value is Mistake {
  return Object.hasOwn(MISTAKES, value);
}
