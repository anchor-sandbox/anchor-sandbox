'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { EventLog } from '@/components/EventLog';
import { TransactionCard } from '@/components/TransactionCard';
import { Button, Card, ErrorNote, Mono } from '@/components/ui';
import { WalletPanel } from '@/components/WalletPanel';
import {
  api,
  eventStreamUrl,
  storeSession,
  type LiveEvent,
  type ReportLinks,
  type Scenario,
  type SessionView,
  type TxDetail,
} from '@/lib/api';
import { useApi, useInfo } from '@/lib/hooks';
import { currentSession, ensureSession, setScenario } from '@/lib/session';

/** Every kind the server streams (see recorder.note and recorder.observe/http). */
const KINDS = [
  'http',
  'obs',
  'scenario',
  'run_started',
  'payment_returned',
  'payment_return_failed',
  'callback',
  'processor_error',
  'report',
];

export default function InspectorPage() {
  const { data: info, error: infoError } = useInfo();
  const { data: sc } = useApi<{ scenarios: Scenario[] }>('/control/scenarios');
  const [session, setSession] = useState<SessionView | undefined>();
  const [needsSession, setNeedsSession] = useState(false);
  const [txs, setTxs] = useState<TxDetail[]>([]);
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [filter, setFilter] = useState<'all' | 'http' | 'sandbox'>('all');
  const [live, setLive] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [scale, setScale] = useState('1');
  const [report, setReport] = useState<
    { links: ReportLinks; ok: boolean; summary: Record<string, number> } | undefined
  >();
  const [busy, setBusy] = useState<string | undefined>();
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const loadTxs = useCallback(async () => {
    try {
      setTxs((await api<{ transactions: TxDetail[] }>('/control/transactions')).transactions);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  // Session: local mode has one; the hosted demo asks before creating a private one.
  useEffect(() => {
    if (!info) return;
    currentSession(info)
      .then((s) => {
        if (!s) return setNeedsSession(true);
        setSession(s);
        setScale(String(s.time_scale));
      })
      .catch((e: Error) => setError(e.message));
  }, [info]);

  // History, then the live stream.
  useEffect(() => {
    if (!session) return;
    let closed = false;
    const add = (e: LiveEvent) =>
      setEvents((prev) => (prev.some((p) => p.seq === e.seq) ? prev : [...prev, e].slice(-1000)));
    api<{ events: LiveEvent[] }>('/control/events?limit=1000')
      .then((r) => {
        if (closed) return;
        setEvents(r.events);
        return loadTxs();
      })
      .catch((e: Error) => setError(e.message));
    const es = new EventSource(eventStreamUrl());
    es.onopen = () => setLive(true);
    es.onerror = () => setLive(false);
    const onEvent = (m: MessageEvent<string>) => {
      const e = JSON.parse(m.data) as LiveEvent;
      add(e);
      if (e.kind === 'obs' || e.kind === 'payment_returned' || e.kind === 'run_started') {
        clearTimeout(reloadTimer.current);
        reloadTimer.current = setTimeout(loadTxs, 250);
      }
      if (e.kind === 'scenario')
        api<SessionView>('/control/session')
          .then(setSession)
          .catch(() => undefined);
    };
    for (const k of KINDS) es.addEventListener(k, onEvent as EventListener);
    return () => {
      closed = true;
      es.close();
      clearTimeout(reloadTimer.current);
    };
  }, [session?.id, loadTxs]); // eslint-disable-line react-hooks/exhaustive-deps

  async function act(name: string, fn: () => Promise<void>) {
    setBusy(name);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  }

  const startSession = () =>
    act('session', async () => {
      const s = await ensureSession(info!);
      setNeedsSession(false);
      setSession(s);
    });

  const newSession = () =>
    act('session', async () => {
      storeSession(null);
      setEvents([]);
      setTxs([]);
      setReport(undefined);
      setSession(await ensureSession(info!));
    });

  const chooseScenario = (id: string) =>
    act('scenario', async () => {
      const t = Number(scale);
      setSession(await setScenario(info!, id, Number.isFinite(t) ? t : undefined));
    });

  const applyScale = () =>
    act('scale', async () => {
      const t = Number(scale);
      if (!Number.isFinite(t) || t < 0.01 || t > 10)
        throw new Error('Time scale must be between 0.01 and 10.');
      setSession(await setScenario(info!, session!.scenario, t));
    });

  const startRun = () =>
    act('run', async () => {
      setSession(await api<SessionView>('/control/runs', { method: 'POST', body: {} }));
      setReport(undefined);
    });

  const createReport = () =>
    act('report', async () => {
      const r = await api<{
        links: ReportLinks;
        ok: boolean;
        report: { summary: Record<string, number> };
      }>('/control/reports', {
        method: 'POST',
        body: {},
      });
      setReport({ links: r.links, ok: r.ok, summary: r.report.summary });
    });

  const current = sc?.scenarios.find((s) => s.id === session?.scenario);

  return (
    <main className="mx-auto max-w-6xl space-y-4 px-4 py-8">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">Inspector</h1>
        {session && (
          <span
            className={`rounded-full px-2 py-0.5 text-xs ${live ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-200 text-gray-700'}`}
            data-testid="live"
          >
            {live ? 'live' : 'connecting…'}
          </span>
        )}
      </div>
      {infoError && <ErrorNote>Could not reach the sandbox API: {infoError}</ErrorNote>}
      {error && <ErrorNote>{error}</ErrorNote>}

      {needsSession && info && (
        <Card title="Start a private session">
          <p className="mb-3 text-sm text-gray-700">
            On the hosted demo each visitor gets a private session: your scenario, transactions and
            logs are visible only in this browser. Sessions and everything in them are deleted after{' '}
            {info.limits?.session_ttl_hours ?? 24} hours, and each session can receive at most{' '}
            {info.limits?.max_sbx_per_session ?? '—'} SBX.
          </p>
          <Button onClick={startSession} disabled={busy === 'session'}>
            {busy === 'session' ? 'Starting…' : 'Start my session'}
          </Button>
        </Card>
      )}

      {session && info && sc && (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card
              title="Scenario"
              actions={
                info.hosted ? (
                  <Button variant="secondary" onClick={newSession} disabled={!!busy}>
                    New session
                  </Button>
                ) : undefined
              }
            >
              <div className="space-y-3 text-sm">
                <label className="block">
                  <span className="text-gray-600">Active scenario</span>
                  <select
                    className="mt-1 block w-full rounded-md border border-gray-300 px-2 py-1.5"
                    value={session.scenario}
                    onChange={(e) => chooseScenario(e.target.value)}
                    disabled={!!busy}
                    data-testid="scenario-select"
                  >
                    {sc.scenarios.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title} ({s.id})
                      </option>
                    ))}
                  </select>
                </label>
                {current && (
                  <p className="text-gray-700">
                    {current.anchorBehaviour}{' '}
                    <span className="text-gray-500">
                      A correct wallet: {current.expectedWallet}
                    </span>
                  </p>
                )}
                <div className="flex flex-wrap items-end gap-2">
                  <label>
                    <span className="block text-gray-600">Time scale</span>
                    <input
                      type="number"
                      min={0.01}
                      max={10}
                      step={0.01}
                      value={scale}
                      onChange={(e) => setScale(e.target.value)}
                      className="w-28 rounded-md border border-gray-300 px-2 py-1"
                    />
                  </label>
                  <Button variant="secondary" onClick={applyScale} disabled={!!busy}>
                    Apply
                  </Button>
                  <span className="text-xs text-gray-500">
                    0.1 runs scenario delays ten times faster.
                  </span>
                </div>
                <p className="text-xs text-gray-500">
                  Session <Mono>{session.id}</Mono>
                  {session.accounts.length > 0 && (
                    <>
                      {' '}
                      · accounts{' '}
                      {session.accounts.map((a) => (
                        <Mono key={a}>
                          {a.slice(0, 6)}…{a.slice(-4)}
                        </Mono>
                      ))}
                    </>
                  )}
                </p>
              </div>
            </Card>

            <Card title="Wallet report">
              <div className="space-y-3 text-sm">
                <p className="text-gray-700">
                  A report grades everything this session observed since the current run started (
                  {new Date(session.run_started_at).toLocaleString()}). Scenarios used in this run:{' '}
                  {session.run_scenarios.map((s) => (
                    <Mono key={s}>{s}</Mono>
                  ))}
                  .
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button onClick={createReport} disabled={!!busy}>
                    {busy === 'report' ? 'Grading…' : 'Create wallet report'}
                  </Button>
                  <Button variant="secondary" onClick={startRun} disabled={!!busy}>
                    Start a new run
                  </Button>
                </div>
                {report && (
                  <p role="status" data-testid="report-created">
                    {report.summary.pass} pass, {report.summary.fail} fail,{' '}
                    {report.summary.not_tested} not tested.{' '}
                    <Link
                      className="text-indigo-700 underline"
                      href={new URL(report.links.page).pathname}
                    >
                      Open the report
                    </Link>
                  </p>
                )}
              </div>
            </Card>
          </div>

          <WalletPanel info={info} onSession={setSession} />

          <Card title={`Transactions (${txs.length})`}>
            {txs.length === 0 ? (
              <p className="text-sm text-gray-500">
                No transactions yet. Start a SEP-24 deposit or withdrawal from your wallet against{' '}
                <Mono>{info.home_domain}</Mono>.
              </p>
            ) : (
              <div className="space-y-2">
                {txs.map((t) => (
                  <TransactionCard key={t.id} tx={t} info={info} onChange={loadTxs} />
                ))}
              </div>
            )}
          </Card>

          <Card
            title="Live log"
            actions={
              <div className="flex gap-1" role="group" aria-label="Filter the log">
                {(['all', 'http', 'sandbox'] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => setFilter(f)}
                    aria-pressed={filter === f}
                    className={`rounded px-2 py-0.5 text-xs ${filter === f ? 'bg-indigo-600 text-white' : 'bg-gray-100'}`}
                  >
                    {f === 'http' ? 'HTTP' : f === 'sandbox' ? 'Sandbox events' : 'All'}
                  </button>
                ))}
              </div>
            }
          >
            <EventLog events={events} filter={filter} />
          </Card>
        </>
      )}
    </main>
  );
}
