import { describe, expect, it } from 'vitest';
import { buildReport, failedRules, renderHtml, renderJUnit } from '../src/report.ts';
import type { Observation } from '../src/observations.ts';

const T0 = 1_800_000_000_000;
const obs: Observation[] = [
  { type: 'request', at: T0, method: 'GET', route: '/auth', status: 200, client: 'GABC' },
  { type: 'challenge', at: T0, sep: '10', account: 'GABC', challengeId: 'c1', variant: 'valid' },
];

describe('report', () => {
  const report = buildReport({
    id: 'r1',
    now: T0 + 10_000,
    mode: 'offline',
    homeDomain: 'localhost:8000',
    observations: obs,
  });

  it('summarises results', () => {
    expect(report.summary.fail).toBe(1); // sep1.discovery: no stellar.toml before /auth
    expect(report.accounts).toEqual(['GABC']);
    expect(failedRules(report).map((r) => r.ruleId)).toEqual(['sep1.discovery']);
    expect(failedRules(report, ['sep24.checks_info'])).toEqual([]);
    const total = Object.values(report.summary).reduce((a, b) => a + b, 0);
    expect(total).toBe(report.results.length);
  });

  it('restricts to chosen rules', () => {
    const r = buildReport({
      id: 'r2',
      now: T0,
      mode: 'testnet',
      homeDomain: 'x',
      observations: obs,
      rules: ['sep24.checks_info'],
    });
    expect(r.results.map((x) => x.ruleId)).toEqual(['sep24.checks_info']);
  });

  it('renders JUnit with one failure', () => {
    const xml = renderJUnit(report);
    expect(xml).toContain('<testsuites');
    expect(xml.match(/<failure /g)).toHaveLength(1);
    expect(xml).toContain('sep1.discovery');
    expect(xml).not.toMatch(/<(?!\?|\/|testsuites|testsuite|testcase|failure|skipped|system-out)/);
  });

  it('renders escaped, self-contained HTML that labels offline results', () => {
    const evil = buildReport({
      id: '<script>',
      now: T0,
      mode: 'offline',
      homeDomain: '"x"',
      observations: [],
    });
    const html = renderHtml(evil);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('simulated');
    expect(html).toContain('testnet, unaudited');
  });
});
