'use client';
import { useState } from 'react';
import type { HttpEntry, LiveEvent } from '@/lib/api';
import { Mono } from './ui';

function pretty(body: string | undefined): string {
  if (!body) return '';
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

function Headers({ h }: { h: Record<string, string> }) {
  return (
    <pre className="max-h-48 overflow-auto rounded bg-gray-50 p-2 text-xs">
      {Object.entries(h)
        .map(([k, v]) => `${k}: ${v}`)
        .join('\n')}
    </pre>
  );
}

function HttpRow({ e }: { e: HttpEntry }) {
  const [open, setOpen] = useState(false);
  const color =
    e.status >= 500 ? 'text-red-700' : e.status >= 400 ? 'text-amber-700' : 'text-emerald-700';
  return (
    <li className="border-b border-gray-100" data-testid="http-event">
      <button
        className="flex w-full flex-wrap items-center gap-2 px-2 py-1 text-left text-xs"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <span className="font-mono text-gray-500">{new Date(e.at).toLocaleTimeString()}</span>
        <span className="w-12 font-mono font-semibold">{e.method}</span>
        <span className={`font-mono ${color}`}>{e.status}</span>
        <span className="font-mono">{e.url.length > 90 ? `${e.url.slice(0, 90)}…` : e.url}</span>
        {e.fault && <span className="rounded bg-red-100 px-1.5 text-red-800">{e.fault}</span>}
        <span className="ml-auto text-gray-400">{e.durationMs} ms</span>
      </button>
      {open && (
        <div className="grid gap-2 px-2 pb-2 md:grid-cols-2">
          <div className="space-y-1">
            <h4 className="text-xs font-semibold">Request</h4>
            <Headers h={e.requestHeaders} />
            {e.requestBody && (
              <pre className="max-h-64 overflow-auto rounded bg-gray-50 p-2 text-xs">
                {pretty(e.requestBody)}
              </pre>
            )}
          </div>
          <div className="space-y-1">
            <h4 className="text-xs font-semibold">Response</h4>
            <Headers h={e.responseHeaders} />
            {e.responseBody && (
              <pre className="max-h-64 overflow-auto rounded bg-gray-50 p-2 text-xs">
                {pretty(e.responseBody)}
              </pre>
            )}
          </div>
          {e.decoded !== undefined && (
            <div className="md:col-span-2">
              <h4 className="text-xs font-semibold">Decoded</h4>
              <pre className="max-h-64 overflow-auto rounded bg-indigo-50 p-2 text-xs">
                {JSON.stringify(e.decoded, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function describeObs(d: Record<string, unknown>): string {
  switch (d.type) {
    case 'status_change':
      return `${String(d.txId).slice(0, 8)} ${d.from ?? '∅'} → ${d.to}`;
    case 'payment':
      return `payment ${String(d.amount)} SBX${d.txId ? ` for ${String(d.txId).slice(0, 8)}` : ' (no matching transaction)'}${d.duplicate ? ', duplicate' : ''}${d.simulated ? ' (simulated)' : ''}`;
    case 'challenge':
      return `SEP-${d.sep} challenge served (${d.variant})`;
    case 'challenge_submitted':
      return `SEP-${d.sep} challenge submitted (${d.variant})`;
    case 'token_issued':
      return `SEP-${d.sep} token issued to ${String(d.account).slice(0, 8)}…`;
    case 'interactive':
      return `interactive ${d.event} ${String(d.txId ?? '').slice(0, 8)}`;
    default:
      return String(d.type);
  }
}

export function EventLog({
  events,
  filter,
}: {
  events: LiveEvent[];
  filter: 'all' | 'http' | 'sandbox';
}) {
  const shown = events
    .filter((e) => !(e.kind === 'obs' && (e.data as { type?: string }).type === 'request'))
    .filter((e) => filter === 'all' || (filter === 'http' ? e.kind === 'http' : e.kind !== 'http'))
    .slice(-300)
    .reverse();
  if (shown.length === 0)
    return (
      <p className="px-2 py-4 text-sm text-gray-500">
        Nothing yet. Point a wallet at this sandbox and requests appear here as they happen.
      </p>
    );
  return (
    <ul className="max-h-[32rem] overflow-auto">
      {shown.map((e) =>
        e.kind === 'http' ? (
          <HttpRow key={e.seq} e={e.data as HttpEntry} />
        ) : (
          <li
            key={e.seq}
            className="flex flex-wrap gap-2 border-b border-gray-100 px-2 py-1 text-xs"
            data-testid="sandbox-event"
          >
            <span className="font-mono text-gray-500">{new Date(e.at).toLocaleTimeString()}</span>
            <span className="rounded bg-gray-100 px-1.5">
              {e.kind === 'obs' ? 'observed' : e.kind}
            </span>
            <span>
              {e.kind === 'obs' ? (
                describeObs(e.data as Record<string, unknown>)
              ) : (
                <Mono>{JSON.stringify(e.data)}</Mono>
              )}
            </span>
          </li>
        ),
      )}
    </ul>
  );
}
