// Public types of the anchor-sandbox library. test/types.ts checks that the implementation matches.

export type RuleStatus = 'pass' | 'fail' | 'not_tested' | 'not_observable';

export interface StandardRef {
  sep: string;
  section: string;
  url: string;
}

export interface RuleResult {
  ruleId: string;
  title: string;
  status: RuleStatus;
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
  summary: Record<RuleStatus, number>;
  results: RuleResult[];
}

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

export declare class ControlClient {
  readonly url: string;
  constructor(url: string, opts?: { session?: string; token?: string; fetch?: typeof fetch });
  request<T>(method: string, path: string, body?: unknown): Promise<T>;
  info(): Promise<
    { mode: string; home_domain: string; public_url: string } & Record<string, unknown>
  >;
  setScenario(scenario: string, timeScale?: number): Promise<unknown>;
  startRun(): Promise<unknown>;
  transactions(): Promise<{ transactions: Array<Record<string, unknown>> }>;
  advance(id: string, status: string, message?: string): Promise<unknown>;
  report(opts?: { rules?: string[]; failOn?: string[] }): Promise<ReportResponse>;
  reportFile(id: string, format: 'json' | 'html' | 'xml'): Promise<string>;
}

export interface SandboxOptions {
  /** "offline" (default) simulates payments; "testnet" settles on Stellar testnet. */
  mode?: 'offline' | 'testnet';
  /** 0 (default) picks a free port. */
  port?: number;
  host?: string;
  publicUrl?: string;
  homeDomain?: string;
  /** Scenario at start, e.g. "successful_deposit". */
  defaultScenario?: string;
  /** Multiply scenario delays; 0.1 runs them ten times faster. */
  timeScale?: number;
  dataDir?: string;
  /** ":memory:" (default), a SQLite file path or a postgres:// URL. */
  databaseUrl?: string;
  logLevel?: 'silent' | 'info' | 'debug';
}

export interface RunningSandbox {
  url: string;
  homeDomain: string;
  control: ControlClient;
  close(): Promise<void>;
}

export declare function startSandbox(opts?: SandboxOptions): Promise<RunningSandbox>;
export declare function assertNoFailedRules(report: WalletReport, only?: string[]): void;
