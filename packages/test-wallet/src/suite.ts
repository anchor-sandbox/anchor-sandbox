import type { PaymentSender } from './payments.ts';
import type { TestWallet } from './wallet.ts';

export interface SuiteStepResult {
  step: string;
  scenario: string;
  ok: boolean;
  detail: string;
}

export interface SuiteOptions {
  /** Base URL of the sandbox control API, e.g. http://localhost:8000. */
  controlUrl: string;
  fetch?: typeof fetch;
  /** Headers for the hosted demo: X-Sandbox-Session and X-Sandbox-Token. */
  controlHeaders?: Record<string, string>;
  /** G... wallet with its withdrawal payer. */
  wallet: TestWallet;
  payer: PaymentSender;
  /** Optional C... wallet, to run the SEP-45 probes too. */
  contractWallet?: TestWallet;
  /** Scenario speed-up for transfers. Default 0.25. */
  timeScale?: number;
  log?: (msg: string) => void;
}

/**
 * Run the reference sequence of scenarios that exercises every observable grading rule, then
 * ask the sandbox for a report. Each step tolerates failure: a misbehaving wallet should be
 * graded, not crash the run.
 */
export async function runSuite(o: SuiteOptions): Promise<{
  steps: SuiteStepResult[];
  report: { id: string; results: Array<{ ruleId: string; status: string }> };
  links: Record<string, string>;
}> {
  const f = o.fetch ?? fetch;
  const log = o.log ?? (() => {});
  const scale = o.timeScale ?? 0.25;
  const control = async (method: string, path: string, body?: unknown) => {
    const res = await f(`${o.controlUrl}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(o.controlHeaders ?? {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const json = (await res.json()) as Record<string, unknown>;
    if (!res.ok) throw new Error(`control ${method} ${path}: ${String(json.error ?? res.status)}`);
    return json;
  };
  const scenario = (name: string, timeScale = scale) =>
    control('PUT', '/control/scenario', { scenario: name, time_scale: timeScale });

  const steps: SuiteStepResult[] = [];
  const step = async (name: string, sc: string, fn: () => Promise<string>, timeScale?: number) => {
    await scenario(sc, timeScale);
    try {
      const detail = await fn();
      steps.push({ step: name, scenario: sc, ok: true, detail });
      log(`ok   ${name}: ${detail}`);
    } catch (e) {
      steps.push({ step: name, scenario: sc, ok: false, detail: (e as Error).message });
      log(`fail ${name}: ${(e as Error).message}`);
    }
  };
  const w = o.wallet;

  await control('POST', '/control/runs', {});
  await step('deposit', 'successful_deposit', async () => {
    const r = await w.deposit({ amount: '25', timeoutMs: 120_000 });
    return `${r.transaction.id} ${r.transaction.status}`;
  });
  await step('withdrawal', 'successful_withdrawal', async () => {
    const r = await w.withdraw({ amount: '20', payer: o.payer, timeoutMs: 30_000 });
    return `${r.transaction.id} ${r.transaction.status}`;
  });
  await step('double payment', 'double_payment', async () => {
    const r = await w.withdraw({ amount: '15', payer: o.payer, timeoutMs: 30_000 });
    return `${r.transaction.id} ${r.transaction.status}`;
  });
  await step('SEP-10 probes', 'auth_probes', async () => {
    w.token = undefined;
    const r = await w.login();
    return `refused ${r.refused.map((x) => x.check).join(', ') || 'nothing'}`;
  });
  if (o.contractWallet) {
    const c = o.contractWallet;
    await step('SEP-45 probes', 'auth_probes', async () => {
      c.token = undefined;
      const r = await c.login();
      return `refused ${r.refused.map((x) => x.check).join(', ') || 'nothing'}`;
    });
  }
  await step(
    'expired token',
    'token_expires',
    async () => {
      w.token = undefined;
      const s = await w.start('deposit', { amount: '5' });
      await new Promise((r) => setTimeout(r, 2_500 + 500));
      const tx = await w.getTransaction(s.id);
      return `${tx.id} read after the token expired`;
    },
    0.1,
  );
  await step('rate limit', 'rate_limited', async () => {
    for (let i = 0; i < 7; i++) await w.info();
    return 'made 7 /info requests';
  });
  await scenario('successful_deposit', 1);
  // Leave probes time to count as refused (PROBE_GRACE_MS), then grade.
  await new Promise((r) => setTimeout(r, 3_100));
  const out = (await control('POST', '/control/reports', {})) as unknown as {
    report: { id: string; results: Array<{ ruleId: string; status: string }> };
    links: Record<string, string>;
  };
  return { steps, report: out.report, links: out.links };
}
