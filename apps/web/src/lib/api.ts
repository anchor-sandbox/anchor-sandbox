// Client for the sandbox's own HTTP API. Every number and list the pages show comes from here.

/** Same origin when the sandbox serves the pages; NEXT_PUBLIC_SANDBOX_URL for `next dev`. */
export const API = (process.env.NEXT_PUBLIC_SANDBOX_URL ?? '').replace(/\/+$/, '');

const SESSION_KEY = 'anchor-sandbox-session';

export interface StoredSession {
  id: string;
  token: string;
}

export function storedSession(): StoredSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const v = JSON.parse(
      window.localStorage.getItem(SESSION_KEY) ?? 'null',
    ) as StoredSession | null;
    return v && typeof v.id === 'string' && typeof v.token === 'string' ? v : null;
  } catch {
    return null;
  }
}

export function storeSession(s: StoredSession | null): void {
  if (s) window.localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  else window.localStorage.removeItem(SESSION_KEY);
}

export class ApiError extends Error {
  readonly status: number;
  readonly body: Record<string, unknown>;
  constructor(status: number, body: Record<string, unknown>) {
    super(typeof body.error === 'string' ? body.error : `HTTP ${status}`);
    this.status = status;
    this.body = body;
  }
}

export async function api<T>(
  path: string,
  init: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
    session?: boolean;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  const s = init.session === false ? null : storedSession();
  if (s) {
    headers['x-sandbox-session'] = s.id;
    headers['x-sandbox-token'] = s.token;
  }
  const res = await fetch(`${API}${path}`, {
    method: init.method ?? 'GET',
    headers,
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let body: Record<string, unknown>;
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    body = { error: text.slice(0, 200) };
  }
  if (!res.ok) throw new ApiError(res.status, body);
  return body as T;
}

/** EventSource cannot send headers, so the hosted session travels in the query string. */
export function eventStreamUrl(): string {
  const s = storedSession();
  const q = s ? `?session=${encodeURIComponent(s.id)}&token=${encodeURIComponent(s.token)}` : '';
  return `${API}/control/events/stream${q}`;
}

export interface StandardRef {
  sep: string;
  section: string;
  url: string;
}

export interface Info {
  name: string;
  notice: string;
  mode: 'testnet' | 'offline';
  hosted: boolean;
  network_passphrase: string;
  horizon_url: string;
  rpc_url: string;
  home_domain: string;
  public_url: string;
  signing_key: string;
  distribution_account: string;
  asset: { code: string; issuer: string; id: string; contract_id: string };
  web_auth_contract_id: string | null;
  limits: { session_ttl_hours: number; max_sbx_per_session: string } | null;
  statuses: Record<string, string>;
}

export interface Scenario {
  id: string;
  title: string;
  category: string;
  anchorBehaviour: string;
  expectedWallet: string;
  appliesTo: Array<'deposit' | 'withdrawal'>;
  magicAmount?: string;
  statusPath?: Partial<Record<'deposit' | 'withdrawal', string[]>>;
  standards: StandardRef[];
  rules: string[];
}

export interface SessionView {
  id: string;
  created_at: string;
  updated_at: string;
  scenario: string;
  time_scale: number;
  accounts: string[];
  run_started_at: string;
  run_scenarios: string[];
  token?: string | null;
}

export interface TxDetail {
  id: string;
  kind: 'deposit' | 'withdrawal';
  status: string;
  status_eta?: number;
  message?: string;
  amount_in?: string;
  amount_out?: string;
  amount_fee?: string;
  started_at: string;
  completed_at?: string;
  stellar_transaction_id?: string;
  external_transaction_id?: string;
  withdraw_anchor_account?: string;
  withdraw_memo?: string;
  to?: string;
  from?: string;
  refunds?: unknown;
  more_info_url?: string;
  sandbox: {
    scenario: string;
    account: string;
    next: { step: string; at: number } | null;
    allowed_next_statuses: string[];
    timeline: Array<{ at: string; from: string | null; to: string; message?: string; by: string }>;
    payments: Array<{
      hash: string;
      amount: string;
      at: number;
      from: string;
      simulated?: boolean;
    }>;
    match_id: string | null;
    interactive_url: string;
  };
}

export interface LiveEvent {
  seq: number;
  at: number;
  kind: string;
  data: unknown;
}

export interface HttpEntry {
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
  decoded?: unknown;
  fault?: string;
}

export interface RuleResult {
  ruleId: string;
  title: string;
  status: 'pass' | 'fail' | 'not_tested' | 'not_observable';
  summary: string;
  evidence: string[];
  standard: StandardRef;
  scenario?: string;
}

export interface WalletReport {
  id: string;
  createdAt: string;
  mode: 'testnet' | 'offline';
  homeDomain: string;
  accounts: string[];
  scenarios: string[];
  summary: Record<RuleResult['status'], number>;
  results: RuleResult[];
}

export interface ReportLinks {
  page: string;
  json: string;
  html: string;
  junit: string;
}

export interface RuleInfo {
  id: string;
  title: string;
  description: string;
  standard: StandardRef;
  scenario: string | null;
  observable: boolean;
}
