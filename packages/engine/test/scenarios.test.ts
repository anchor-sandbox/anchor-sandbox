import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  SCENARIOS,
  type ScenarioId,
  SCENARIO_IDS,
  getScenario,
  isScenarioId,
  resolveTransferScenario,
  scaled,
  scenarioForAmount,
} from '../src/scenarios.ts';
import { getRule } from '../src/grading.ts';

const REQUIRED = [
  'successful_deposit',
  'successful_withdrawal',
  'needs_more_info',
  'customer_rejected',
  'stuck_pending',
  'deposit_expires',
  'on_hold',
  'missing_trustline',
  'account_missing',
  'amount_too_small',
  'amount_too_large',
  'full_refund',
  'partial_refund',
  'error_message',
  'quote_expires',
  'slow_responses',
  'random_errors',
  'rate_limited',
  'token_expires',
  'malformed_response',
  'wrong_memo',
  'double_payment',
  'wrong_network',
  'popup_closed',
];

describe('scenarios', () => {
  it('covers every required scenario, at least 20', () => {
    expect(SCENARIOS.length).toBeGreaterThanOrEqual(20);
    for (const id of REQUIRED) expect(isScenarioId(id), id).toBe(true);
    expect(SCENARIOS.map((s) => s.id)).toEqual([...SCENARIO_IDS]);
  });

  it.each(SCENARIOS.map((s) => [s.id, s] as const))('%s is fully described', (_id, s) => {
    expect(s.title.length).toBeGreaterThan(3);
    expect(s.anchorBehaviour.length).toBeGreaterThan(20);
    expect(s.expectedWallet.length).toBeGreaterThan(20);
    expect(s.standards.length).toBeGreaterThan(0);
    for (const r of s.rules)
      expect(getRule(r), `${s.id} references unknown rule ${r}`).toBeDefined();
  });

  it('magic amounts are unique and resolve', () => {
    const magic = SCENARIOS.filter((s) => s.magicAmount);
    expect(new Set(magic.map((s) => s.magicAmount)).size).toBe(magic.length);
    for (const s of magic) expect(scenarioForAmount(s.magicAmount)?.id).toBe(s.id);
    expect(scenarioForAmount('10.070')?.id).toBe('full_refund');
    expect(scenarioForAmount('010.07')?.id).toBe('full_refund');
    expect(scenarioForAmount('25')).toBeUndefined();
    expect(scenarioForAmount('abc')).toBeUndefined();
    expect(scenarioForAmount(undefined)).toBeUndefined();
  });

  it('a magic amount wins over the session scenario', () => {
    expect(resolveTransferScenario({ ...DEFAULT_CONFIG, scenario: 'on_hold' }, '10.09').id).toBe(
      'error_message',
    );
    expect(resolveTransferScenario({ ...DEFAULT_CONFIG, scenario: 'on_hold' }, '12').id).toBe(
      'on_hold',
    );
    expect(resolveTransferScenario(DEFAULT_CONFIG).id).toBe('successful_deposit');
  });

  it('a scenario for the other kind of transfer gives way to the plain success scenario', () => {
    const cfg = (scenario: ScenarioId) => ({ ...DEFAULT_CONFIG, scenario });
    expect(resolveTransferScenario(cfg('successful_deposit'), '20', 'withdrawal').id).toBe(
      'successful_withdrawal',
    );
    expect(resolveTransferScenario(cfg('wrong_memo'), '20', 'deposit').id).toBe(
      'successful_deposit',
    );
    expect(resolveTransferScenario(cfg('wrong_memo'), '20', 'withdrawal').id).toBe('wrong_memo');
    expect(resolveTransferScenario(cfg('on_hold'), '20', 'withdrawal').id).toBe('on_hold');
    // Every scenario resolves to one that applies, for both kinds.
    for (const s of SCENARIOS)
      for (const kind of ['deposit', 'withdrawal'] as const)
        expect(resolveTransferScenario(cfg(s.id), undefined, kind).appliesTo).toContain(kind);
  });

  it('scales delays', () => {
    expect(scaled(10_000, { timeScale: 0.05 })).toBe(500);
    expect(scaled(10_000, { timeScale: 0 })).toBe(0);
    expect(() => getScenario('nope' as never)).toThrow();
  });
});
