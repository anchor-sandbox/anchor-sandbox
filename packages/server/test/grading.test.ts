import { RULES } from '@anchor-sandbox/engine';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import {
  MISTAKES,
  OfflinePaymentSender,
  runSuite,
  type Mistake,
} from '@anchor-sandbox/test-wallet';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { HOME, LocalSep45Verifier, injectFetch, json, offlineSandbox, wallet } from './helpers.ts';

const CONTRACT = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';

async function gradeWallet(mistakes: Mistake[]) {
  const verifier = new LocalSep45Verifier();
  const sb = await offlineSandbox({ webAuthContractId: CONTRACT, sep45Verifier: verifier });
  try {
    const signer = Keypair.random();
    const w = wallet(sb, { signer, mistakes, pollIntervalMs: 1100 });
    const owner = Keypair.random();
    const contract = StrKey.encodeContract(randomBytes(32));
    verifier.owners.set(contract, owner.publicKey());
    const c = wallet(sb, {
      signer: owner,
      contractAccount: contract,
      mistakes,
      latestLedger: async () => verifier.ledger,
    });
    const payer = new OfflinePaymentSender({
      baseUrl: `http://${HOME}`,
      from: signer.publicKey(),
      fetch: injectFetch(sb.app),
    });
    const r = await runSuite({
      controlUrl: `http://${HOME}`,
      fetch: injectFetch(sb.app),
      wallet: w,
      payer,
      contractWallet: c,
    });
    const byRule = Object.fromEntries(r.report.results.map((x) => [x.ruleId, x.status]));
    // The report is also served in every format.
    const html = await sb.app.inject({ url: `/api/reports/${r.report.id}.html` });
    const junit = await sb.app.inject({ url: `/api/reports/${r.report.id}.xml` });
    const stored = await json(sb, 'GET', `/api/reports/${r.report.id}.json`);
    return { byRule, steps: r.steps, html, junit, stored, links: r.links };
  } finally {
    await sb.close();
  }
}

describe.concurrent('grading', () => {
  it('a correct wallet passes every observable rule', async () => {
    const r = await gradeWallet([]);
    for (const rule of RULES) {
      expect(r.byRule[rule.id], `${rule.id} (steps: ${JSON.stringify(r.steps)})`).toBe(
        rule.observable ? 'pass' : 'not_observable',
      );
    }
    expect(r.html.statusCode).toBe(200);
    expect(r.html.body).toContain('Sandbox, no real money. Stellar testnet, unaudited.');
    expect(r.html.body).toContain('Offline mode: every payment in this report was simulated.');
    expect(r.junit.headers['content-type']).toMatch(/xml/);
    expect(r.junit.body).toContain('<testsuites');
    expect(r.stored.body.report.summary.fail).toBe(0);
    expect(r.links.page).toMatch(new RegExp(`^http://${HOME}/report/[A-Za-z0-9_-]{16}$`));
  }, 120_000);

  for (const [mistake, rule] of Object.entries(MISTAKES)) {
    it(`a wallet that makes the mistake ${mistake} fails exactly ${rule}`, async () => {
      const r = await gradeWallet([mistake as Mistake]);
      const failed = Object.entries(r.byRule)
        .filter(([, s]) => s === 'fail')
        .map(([id]) => id);
      expect(failed, `failed ${failed.join(', ')}; steps ${JSON.stringify(r.steps)}`).toEqual([
        rule,
      ]);
    }, 120_000);
  }
});

describe('report API', () => {
  it('rejects unknown rules and unknown reports, and filters fail_on', async () => {
    const sb = await offlineSandbox();
    try {
      expect((await json(sb, 'POST', '/control/reports', { rules: ['nope'] })).status).toBe(400);
      expect((await json(sb, 'GET', '/api/reports/AAAAAAAAAAAAAAAA.json')).status).toBe(404);
      expect((await json(sb, 'GET', '/api/reports/../../etc')).status).toBe(404);
      const r = await json(sb, 'POST', '/control/reports', { fail_on: ['sep1.discovery'] });
      expect(r.body).toMatchObject({ ok: true, failed: [] });
      expect(r.body.report.results.every((x: { status: string }) => x.status !== 'fail')).toBe(
        true,
      );
      expect((await json(sb, 'GET', '/control/reports')).body.reports).toHaveLength(1);
      expect((await json(sb, 'GET', '/control/rules')).body.rules.length).toBe(RULES.length);
    } finally {
      await sb.close();
    }
  });
});
