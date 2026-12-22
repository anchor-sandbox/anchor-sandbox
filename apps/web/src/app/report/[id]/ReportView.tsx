'use client';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { Card, ErrorNote, Mono } from '@/components/ui';
import { API, type ReportLinks, type RuleResult, type WalletReport } from '@/lib/api';
import { useApi } from '@/lib/hooks';

const BADGE: Record<RuleResult['status'], string> = {
  pass: 'bg-emerald-600',
  fail: 'bg-red-600',
  not_tested: 'bg-gray-500',
  not_observable: 'bg-slate-400',
};
const LABEL: Record<RuleResult['status'], string> = {
  pass: 'Pass',
  fail: 'Fail',
  not_tested: 'Not tested',
  not_observable: 'Not observable',
};

export function ReportView() {
  const path = usePathname() ?? '';
  const id = decodeURIComponent(path.split('/').filter(Boolean)[1] ?? '');
  const valid = /^[A-Za-z0-9_-]{16}$/.test(id);
  const { data, error } = useApi<{ report: WalletReport; links: ReportLinks }>(
    valid ? `/api/reports/${id}.json` : null,
  );
  const [only, setOnly] = useState<RuleResult['status'] | 'all'>('all');

  if (!valid)
    return (
      <main className="mx-auto max-w-4xl px-4 py-8">
        <ErrorNote>This is not a report link.</ErrorNote>
      </main>
    );
  if (error)
    return (
      <main className="mx-auto max-w-4xl px-4 py-8">
        <ErrorNote>{error}</ErrorNote>
      </main>
    );
  if (!data)
    return (
      <main className="mx-auto max-w-4xl px-4 py-8 text-sm text-gray-500">Loading report…</main>
    );
  const r = data.report;
  const shown = r.results.filter((x) => only === 'all' || x.status === only);
  return (
    <main className="mx-auto max-w-4xl space-y-4 px-4 py-8">
      <h1 className="text-2xl font-bold">Wallet report</h1>
      {r.mode === 'offline' && (
        <p
          className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
          data-testid="simulated"
        >
          Offline mode: every payment in this report was simulated.
        </p>
      )}
      <p className="text-sm text-gray-700">
        Report <Mono>{r.id}</Mono> for <Mono>{r.homeDomain}</Mono>, created{' '}
        {new Date(r.createdAt).toLocaleString()}.
        {r.accounts.length > 0 && (
          <>
            {' '}
            Accounts:{' '}
            {r.accounts.map((a) => (
              <Mono key={a}>{a}</Mono>
            ))}
            .
          </>
        )}
        {r.scenarios.length > 0 && (
          <>
            {' '}
            Scenarios:{' '}
            {r.scenarios.map((s) => (
              <Mono key={s}>{s}</Mono>
            ))}
            .
          </>
        )}
      </p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter results">
        {(['all', 'pass', 'fail', 'not_tested', 'not_observable'] as const).map((s) => (
          <button
            key={s}
            onClick={() => setOnly(s)}
            aria-pressed={only === s}
            className={`rounded-md border px-3 py-1.5 text-sm ${only === s ? 'border-indigo-600 bg-indigo-50' : 'border-gray-300 bg-white'}`}
          >
            {s === 'all' ? `All ${r.results.length}` : `${r.summary[s]} ${LABEL[s].toLowerCase()}`}
          </button>
        ))}
      </div>
      <p className="text-sm">
        Download:{' '}
        <a className="text-indigo-700 underline" href={`${API}/api/reports/${r.id}.json`}>
          JSON
        </a>{' '}
        ·{' '}
        <a className="text-indigo-700 underline" href={`${API}/api/reports/${r.id}.html`}>
          HTML
        </a>{' '}
        ·{' '}
        <a className="text-indigo-700 underline" href={`${API}/api/reports/${r.id}.xml`}>
          JUnit XML
        </a>
      </p>
      <div className="space-y-3">
        {shown.map((x) => (
          <Card key={x.ruleId}>
            <div
              className="space-y-1 text-sm"
              data-testid="rule"
              data-rule={x.ruleId}
              data-status={x.status}
            >
              <h2 className="text-base font-semibold">
                <span className={`mr-2 rounded px-2 py-0.5 text-xs text-white ${BADGE[x.status]}`}>
                  {LABEL[x.status]}
                </span>
                {x.title}
              </h2>
              <p className="text-gray-500">
                <Mono>{x.ruleId}</Mono>
                {x.scenario && (
                  <>
                    {' '}
                    · scenario <Mono>{x.scenario}</Mono>
                  </>
                )}
              </p>
              <p>{x.summary}</p>
              {x.evidence.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-5">
                  {x.evidence.map((e, i) => (
                    <li key={i}>
                      <Mono>{e}</Mono>
                    </li>
                  ))}
                </ul>
              )}
              <a href={x.standard.url} className="text-indigo-700 underline">
                {x.standard.sep}: {x.standard.section}
              </a>
            </div>
          </Card>
        ))}
      </div>
    </main>
  );
}
