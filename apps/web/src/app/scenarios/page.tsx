'use client';
import Link from 'next/link';
import { Fragment, useMemo, useState } from 'react';
import { Button, Card, ErrorNote, Mono, StatusBadge } from '@/components/ui';
import type { Scenario, SessionView } from '@/lib/api';
import { useApi, useInfo } from '@/lib/hooks';
import { setScenario } from '@/lib/session';

export default function ScenariosPage() {
  const { data: info } = useInfo();
  const { data, error } = useApi<{ scenarios: Scenario[] }>('/control/scenarios');
  const [category, setCategory] = useState('all');
  const [active, setActive] = useState<SessionView | undefined>();
  const [busy, setBusy] = useState<string | undefined>();
  const [actionError, setActionError] = useState<string | undefined>();
  const categories = useMemo(
    () => ['all', ...new Set((data?.scenarios ?? []).map((s) => s.category))],
    [data],
  );
  const shown = (data?.scenarios ?? []).filter(
    (s) => category === 'all' || s.category === category,
  );

  async function use(id: string) {
    if (!info) return;
    setBusy(id);
    setActionError(undefined);
    try {
      setActive(await setScenario(info, id));
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <main className="mx-auto max-w-6xl space-y-4 px-4 py-8">
      <h1 className="text-2xl font-bold">Scenarios</h1>
      <p className="max-w-3xl text-sm text-gray-700">
        A scenario decides how the sandbox behaves for your session. Select one here, in the
        inspector, or with <Mono>PUT /control/scenario</Mono>. A magic amount selects a scenario for
        one transaction only: start a transfer for exactly that amount.
      </p>
      {error && <ErrorNote>{error}</ErrorNote>}
      {actionError && <ErrorNote>{actionError}</ErrorNote>}
      {active && (
        <p
          role="status"
          className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900"
        >
          Scenario <Mono>{active.scenario}</Mono> is active for your session.{' '}
          <Link href="/inspector" className="underline">
            Watch it in the inspector
          </Link>
          .
        </p>
      )}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by category">
        {categories.map((c) => (
          <button
            key={c}
            onClick={() => setCategory(c)}
            aria-pressed={category === c}
            className={`rounded-full border px-3 py-1 text-sm ${category === c ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-gray-300 bg-white'}`}
          >
            {c}
          </button>
        ))}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {shown.map((s) => (
          <Card
            key={s.id}
            title={
              <span>
                {s.title}{' '}
                <span className="font-mono text-xs font-normal text-gray-500">{s.id}</span>
              </span>
            }
            actions={
              <Button
                onClick={() => use(s.id)}
                disabled={!info || busy !== undefined}
                variant="secondary"
              >
                {busy === s.id ? 'Selecting…' : 'Use this scenario'}
              </Button>
            }
          >
            <div className="space-y-2 text-sm" data-testid={`scenario-${s.id}`}>
              <p>
                <span className="font-medium">Sandbox: </span>
                {s.anchorBehaviour}
              </p>
              <p>
                <span className="font-medium">A correct wallet: </span>
                {s.expectedWallet}
              </p>
              <p className="text-gray-600">
                Category <Mono>{s.category}</Mono> · applies to {s.appliesTo.join(' and ')}
                {s.magicAmount && (
                  <>
                    {' '}
                    · magic amount <Mono>{s.magicAmount}</Mono>
                  </>
                )}
              </p>
              {s.statusPath &&
                Object.entries(s.statusPath).map(([kind, path]) => (
                  <p key={kind} className="flex flex-wrap items-center gap-1">
                    <span className="text-gray-600">{kind}:</span>
                    {(path ?? []).map((st, i) => (
                      <span key={i} className="flex items-center gap-1">
                        {i > 0 && <span aria-hidden>→</span>}
                        <StatusBadge status={st} />
                      </span>
                    ))}
                  </p>
                ))}
              {s.rules.length > 0 && (
                <p className="text-gray-600">
                  Graded by{' '}
                  {s.rules.map((r, i) => (
                    <Fragment key={r}>
                      {i > 0 && ' '}
                      <Mono>{r}</Mono>
                    </Fragment>
                  ))}
                </p>
              )}
              <p className="text-gray-600">
                {s.standards.map((st) => (
                  <a
                    key={st.url + st.section}
                    href={st.url}
                    className="mr-3 text-indigo-700 underline"
                  >
                    {st.sep}: {st.section}
                  </a>
                ))}
              </p>
            </div>
          </Card>
        ))}
      </div>
    </main>
  );
}
