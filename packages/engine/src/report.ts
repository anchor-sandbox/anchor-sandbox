import { grade, type RuleResult, type RuleStatus } from './grading.ts';
import type { Observation } from './observations.ts';

export interface WalletReport {
  id: string;
  createdAt: string;
  /** "testnet" when payments were real, "offline" when every payment was simulated. */
  mode: 'testnet' | 'offline';
  homeDomain: string;
  accounts: string[];
  scenarios: string[];
  summary: Record<RuleStatus, number>;
  results: RuleResult[];
}

export interface BuildReportInput {
  id: string;
  now: number;
  mode: 'testnet' | 'offline';
  homeDomain: string;
  observations: readonly Observation[];
  scenarios?: string[];
  rules?: readonly string[];
}

export function buildReport(input: BuildReportInput): WalletReport {
  const results = grade({ observations: input.observations, now: input.now }, input.rules);
  const summary: Record<RuleStatus, number> = {
    pass: 0,
    fail: 0,
    not_tested: 0,
    not_observable: 0,
  };
  for (const r of results) summary[r.status]++;
  const accounts = new Set<string>();
  for (const o of input.observations) {
    if ((o.type === 'challenge' || o.type === 'token_issued') && o.account) accounts.add(o.account);
  }
  return {
    id: input.id,
    createdAt: new Date(input.now).toISOString(),
    mode: input.mode,
    homeDomain: input.homeDomain,
    accounts: [...accounts],
    scenarios: input.scenarios ?? [],
    summary,
    results,
  };
}

/** Rule ids that failed, optionally restricted to the rules a CI job cares about. */
export function failedRules(report: WalletReport, only?: readonly string[]): RuleResult[] {
  return report.results.filter((r) => r.status === 'fail' && (!only || only.includes(r.ruleId)));
}

function xml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function renderJUnit(report: WalletReport): string {
  const r = report.results;
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites name="AnchorSandbox wallet report" tests="${r.length}" failures="${report.summary.fail}" skipped="${report.summary.not_tested + report.summary.not_observable}">`,
    `  <testsuite name="anchor-sandbox ${xml(report.homeDomain)}" tests="${r.length}" failures="${report.summary.fail}" skipped="${report.summary.not_tested + report.summary.not_observable}" timestamp="${report.createdAt}">`,
  ];
  for (const res of r) {
    lines.push(
      `    <testcase classname="${xml(res.ruleId.split('.')[0] ?? 'rule')}" name="${xml(`${res.ruleId}: ${res.title}`)}">`,
    );
    const body = xml(
      [
        res.summary,
        ...res.evidence,
        `Standard: ${res.standard.sep} ${res.standard.section} ${res.standard.url}`,
      ].join('\n'),
    );
    if (res.status === 'fail')
      lines.push(`      <failure message="${xml(res.summary)}">${body}</failure>`);
    else if (res.status === 'not_tested' || res.status === 'not_observable') {
      lines.push(`      <skipped message="${xml(`${res.status}: ${res.summary}`)}"/>`);
    } else lines.push(`      <system-out>${body}</system-out>`);
    lines.push('    </testcase>');
  }
  lines.push('  </testsuite>', '</testsuites>');
  return lines.join('\n') + '\n';
}

const LABEL: Record<RuleStatus, string> = {
  pass: 'Pass',
  fail: 'Fail',
  not_tested: 'Not tested',
  not_observable: 'Not observable',
};

const COLOR: Record<RuleStatus, string> = {
  pass: '#0f7b3f',
  fail: '#b42318',
  not_tested: '#6b7280',
  not_observable: '#6b5b00',
};

/** A self-contained HTML page: no scripts, no external assets. */
export function renderHtml(report: WalletReport): string {
  const rows = report.results
    .map(
      (r) => `<section class="rule">
  <h2><span class="badge" style="background:${COLOR[r.status]}">${LABEL[r.status]}</span> ${xml(r.title)}</h2>
  <p class="id"><code>${xml(r.ruleId)}</code>${r.scenario ? ` &middot; scenario <code>${xml(r.scenario)}</code>` : ''}</p>
  <p>${xml(r.summary)}</p>
  ${r.evidence.length ? `<ul>${r.evidence.map((e) => `<li><code>${xml(e)}</code></li>`).join('')}</ul>` : ''}
  <p class="std"><a href="${xml(r.standard.url)}">${xml(r.standard.sep)}: ${xml(r.standard.section)}</a></p>
</section>`,
    )
    .join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Wallet report ${xml(report.id)} | AnchorSandbox</title>
<style>
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:860px;margin:0 auto;padding:24px;color:#111827;line-height:1.5}
.banner{background:#fff7ed;border:1px solid #fdba74;padding:8px 12px;border-radius:6px;font-size:14px}
.summary{display:flex;gap:12px;flex-wrap:wrap;margin:16px 0}
.summary div{border:1px solid #e5e7eb;border-radius:6px;padding:8px 12px}
.rule{border-top:1px solid #e5e7eb;padding:12px 0}
.rule h2{font-size:17px;margin:0 0 4px}
.badge{color:#fff;border-radius:4px;padding:2px 8px;font-size:13px;margin-right:6px}
.id{margin:0;color:#4b5563;font-size:14px}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;word-break:break-all}
.std{font-size:14px}
</style>
</head>
<body>
<p class="banner">Sandbox, no real money. Stellar testnet, unaudited.${report.mode === 'offline' ? ' Offline mode: every payment in this report was simulated.' : ''}</p>
<h1>Wallet report</h1>
<p>Report <code>${xml(report.id)}</code> for <code>${xml(report.homeDomain)}</code>, created ${xml(report.createdAt)}.</p>
${report.accounts.length ? `<p>Accounts: ${report.accounts.map((a) => `<code>${xml(a)}</code>`).join(', ')}</p>` : ''}
<div class="summary">
<div><strong>${report.summary.pass}</strong> pass</div>
<div><strong>${report.summary.fail}</strong> fail</div>
<div><strong>${report.summary.not_tested}</strong> not tested</div>
<div><strong>${report.summary.not_observable}</strong> not observable</div>
</div>
${rows}
</body>
</html>
`;
}
