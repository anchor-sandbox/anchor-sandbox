// The library half of the package: start a sandbox inside a test runner (Vitest, Jest, node:test),
// drive it through the control API, and fail on chosen rules.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSandbox, type ConfigInput, type Sandbox } from '@anchor-sandbox/server';
import type { RuleResult, WalletReport } from '@anchor-sandbox/engine';

export interface ReportLinks {
  page: string;
  json: string;
  html: string;
  junit: string;
}

export interface ReportResponse {
  report: WalletReport;
  links: ReportLinks;
  failed: string[];
  ok: boolean;
}

/** A small client for the control API of a running sandbox (local or hosted). */
export class ControlClient {
  readonly url: string;
  private readonly headers: Record<string, string>;
  private readonly f: typeof fetch;

  constructor(url: string, opts: { session?: string; token?: string; fetch?: typeof fetch } = {}) {
    this.url = url.replace(/\/+$/, '');
    this.f = opts.fetch ?? fetch;
    this.headers = {
      ...(opts.session ? { 'x-sandbox-session': opts.session } : {}),
      ...(opts.token ? { 'x-sandbox-token': opts.token } : {}),
    };
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.f(`${this.url}${path}`, {
      method,
      headers: {
        ...this.headers,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      throw new Error(
        `${method} ${path}: the sandbox answered ${res.status} with a body that is not JSON`,
      );
    }
    if (!res.ok) throw new Error(`${method} ${path}: ${String(json.error ?? res.status)}`);
    return json as T;
  }

  info() {
    return this.request<
      { mode: string; home_domain: string; public_url: string } & Record<string, unknown>
    >('GET', '/control/info');
  }
  /** Select a scenario for the session; timeScale speeds scenario delays up (0.01 to 10). */
  setScenario(scenario: string, timeScale?: number) {
    return this.request('PUT', '/control/scenario', {
      scenario,
      ...(timeScale !== undefined ? { time_scale: timeScale } : {}),
    });
  }
  /** Start a new run: the next report grades only what happens after this call. */
  startRun() {
    return this.request('POST', '/control/runs', {});
  }
  transactions() {
    return this.request<{ transactions: Array<Record<string, unknown>> }>(
      'GET',
      '/control/transactions',
    );
  }
  advance(id: string, status: string, message?: string) {
    return this.request('POST', `/control/transactions/${encodeURIComponent(id)}/advance`, {
      status,
      ...(message ? { message } : {}),
    });
  }
  /** Grade the current run. failOn limits which failed rules make `ok` false. */
  report(opts: { rules?: string[]; failOn?: string[] } = {}) {
    return this.request<ReportResponse>('POST', '/control/reports', {
      ...(opts.rules ? { rules: opts.rules } : {}),
      ...(opts.failOn ? { fail_on: opts.failOn } : {}),
    });
  }
  async reportFile(id: string, format: 'json' | 'html' | 'xml'): Promise<string> {
    const res = await this.f(`${this.url}/api/reports/${id}.${format}`);
    if (!res.ok) throw new Error(`report ${id}: ${res.status}`);
    return res.text();
  }
}

export interface RunningSandbox {
  /** Base URL, e.g. http://localhost:8000. */
  url: string;
  /** The home domain to give the wallet under test, e.g. localhost:8000. */
  homeDomain: string;
  control: ControlClient;
  sandbox: Sandbox;
  close(): Promise<void>;
}

/**
 * Start a sandbox for a test suite. Defaults: offline (no network), a random free port,
 * an in-memory database, keys in a fresh temporary directory and no logging. Pass `mode: 'testnet'` to settle on testnet.
 */
export async function startSandbox(opts: ConfigInput = {}): Promise<RunningSandbox> {
  const port = opts.port ?? 0;
  const sandbox = await createSandbox({
    mode: 'offline',
    databaseUrl: ':memory:',
    logLevel: 'silent',
    host: '127.0.0.1',
    dataDir: mkdtempSync(join(tmpdir(), 'anchor-sandbox-')),
    ...opts,
    port,
  });
  const listening = await sandbox.listen();
  const url = sandbox.config.publicUrl;
  return {
    url,
    homeDomain: sandbox.config.homeDomain,
    control: new ControlClient(listening),
    sandbox,
    close: () => sandbox.close(),
  };
}

/** Throw an error that lists every failed rule with its evidence. Use it as a test assertion. */
export function assertNoFailedRules(report: WalletReport, only?: string[]): void {
  const failed: RuleResult[] = report.results.filter(
    (r) => r.status === 'fail' && (!only || only.includes(r.ruleId)),
  );
  if (failed.length === 0) return;
  const lines = failed.map((r) =>
    [
      `✗ ${r.ruleId}: ${r.summary}`,
      ...r.evidence.map((e) => `    ${e}`),
      `    ${r.standard.url}`,
    ].join('\n'),
  );
  throw new Error(
    `The wallet failed ${failed.length} rule${failed.length === 1 ? '' : 's'}:\n${lines.join('\n')}`,
  );
}
