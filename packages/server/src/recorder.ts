import { EventEmitter } from 'node:events';
import type { Observation } from '@anchor-sandbox/engine';
import type { Store } from './store/index.ts';

export interface HttpLogEntry {
  id: string;
  at: number;
  durationMs: number;
  method: string;
  url: string;
  route: string;
  status: number;
  client: string;
  requestHeaders: Record<string, string>;
  requestBody?: string;
  responseHeaders: Record<string, string>;
  responseBody?: string;
  /** Decoded login challenge or token, when the request or response carried one. */
  decoded?: unknown;
  /** Fault the sandbox injected into this exchange, if any. */
  fault?: string;
}

export interface LiveEvent {
  session: string;
  seq: number;
  at: number;
  kind: string;
  data: unknown;
}

const MAX_BODY = 16 * 1024;

export function truncate(body: string | undefined): string | undefined {
  if (body === undefined) return undefined;
  return body.length > MAX_BODY
    ? `${body.slice(0, MAX_BODY)}\n... (${body.length - MAX_BODY} more bytes)`
    : body;
}

/** Hide token signatures in logged headers; the claims stay readable for the inspector. */
export function redactHeaders(h: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) {
    if (v === undefined) continue;
    let s = Array.isArray(v) ? v.join(', ') : String(v);
    if (k.toLowerCase() === 'authorization')
      s = s.replace(/^(Bearer\s+[^.]+\.[^.]+)\.[^\s]+$/i, '$1.<signature hidden>');
    if (k.toLowerCase() === 'cookie') s = '<hidden>';
    out[k] = s;
  }
  return out;
}

/**
 * Writes observations (for grading) and HTTP exchanges (for the inspector) to the store,
 * and fans them out to live listeners.
 */
export class Recorder {
  readonly bus = new EventEmitter();
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
    this.bus.setMaxListeners(1000);
  }

  async observe(session: string, o: Observation): Promise<void> {
    const seq = await this.store.append(session, 'obs', o, o.at);
    this.bus.emit('event', { session, seq, at: o.at, kind: 'obs', data: o } satisfies LiveEvent);
  }

  async http(session: string, entry: HttpLogEntry): Promise<void> {
    const seq = await this.store.append(session, 'http', entry, entry.at);
    this.bus.emit('event', {
      session,
      seq,
      at: entry.at,
      kind: 'http',
      data: entry,
    } satisfies LiveEvent);
  }

  async note(session: string, kind: string, data: Record<string, unknown>): Promise<void> {
    const at = Date.now();
    const seq = await this.store.append(session, kind, data, at);
    this.bus.emit('event', { session, seq, at, kind, data } satisfies LiveEvent);
  }

  async observations(session: string, sinceAt: number): Promise<Observation[]> {
    const ev = await this.store.events<Observation>(session, {
      kinds: ['obs'],
      sinceAt,
      limit: 50_000,
    });
    return ev.map((e) => e.data);
  }
}
