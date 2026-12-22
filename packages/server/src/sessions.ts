import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  DEFAULT_CONFIG,
  type ScenarioId,
  type SessionScenarioConfig,
} from '@anchor-sandbox/engine';
import { StrKey, extractBaseAddress } from '@stellar/stellar-sdk';
import type { Store } from './store/index.ts';

export const LOCAL_SESSION = 'local';

export interface Session {
  id: string;
  /** Secret that lets a browser control and inspect this session (hosted demo only). */
  token?: string;
  createdAt: number;
  updatedAt: number;
  config: SessionScenarioConfig;
  accounts: string[];
  /** Observations before this time are ignored by the report (set when a new run starts). */
  runStartedAt: number;
  /** How many probe challenges each account has been served, keyed "<sep>:<account>". */
  probes: Record<string, number>;
  /** SBX sent out by deposits in this session, in stroops, for the hosted cap. */
  sbxIssuedUnits: string;
  /** Scenarios activated during the current run, for the report. */
  runScenarios: ScenarioId[];
}

export function baseAccount(address: string): string {
  try {
    return extractBaseAddress(address);
  } catch {
    return address;
  }
}

export function newSessionId(): string {
  return `s_${randomBytes(9).toString('base64url')}`;
}

export class Sessions {
  private readonly store: Store;
  private readonly hosted: boolean;
  private readonly defaults: SessionScenarioConfig;
  private readonly cache = new Map<string, Session>();

  constructor(store: Store, opts: { hosted: boolean; defaults?: Partial<SessionScenarioConfig> }) {
    this.store = store;
    this.hosted = opts.hosted;
    this.defaults = { ...DEFAULT_CONFIG, ...opts.defaults };
  }

  get isHosted(): boolean {
    return this.hosted;
  }

  private fresh(id: string, token?: string): Session {
    const now = Date.now();
    return {
      id,
      ...(token ? { token } : {}),
      createdAt: now,
      updatedAt: now,
      config: { ...this.defaults },
      accounts: [],
      runStartedAt: now,
      probes: {},
      sbxIssuedUnits: '0',
      runScenarios: [this.defaults.scenario],
    };
  }

  async get(id: string): Promise<Session | undefined> {
    const cached = this.cache.get(id);
    if (cached) return cached;
    const s = await this.store.get<Session>('sessions', id);
    if (s) this.cache.set(id, s);
    return s;
  }

  async save(s: Session): Promise<void> {
    s.updatedAt = Date.now();
    this.cache.set(s.id, s);
    await this.store.put('sessions', s.id, s.id, s);
  }

  /** The single session used when the sandbox is not hosted. */
  async local(): Promise<Session> {
    const s = await this.get(LOCAL_SESSION);
    if (s) return s;
    const created = this.fresh(LOCAL_SESSION);
    await this.save(created);
    return created;
  }

  /** Create a visitor session for the hosted demo. */
  async create(): Promise<Session> {
    const s = this.fresh(newSessionId(), randomBytes(24).toString('base64url'));
    await this.save(s);
    return s;
  }

  checkToken(s: Session, token: string | undefined): boolean {
    if (!this.hosted) return true;
    if (!s.token || !token) return false;
    const a = Buffer.from(s.token);
    const b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /**
   * The session an account's activity belongs to. Locally that is always the local session.
   * On the hosted demo an account belongs to the session that claimed it, or to its own
   * automatically created session until a visitor claims it.
   */
  async forAccount(address: string): Promise<Session> {
    if (!this.hosted) return this.local();
    const account = baseAccount(address);
    const binding = await this.store.get<{ session: string }>('account_sessions', account);
    if (binding) {
      const s = await this.get(binding.session);
      if (s) return s;
    }
    const s = this.fresh(newSessionId());
    s.accounts.push(account);
    await this.save(s);
    await this.store.put('account_sessions', account, s.id, { session: s.id });
    return s;
  }

  /** Bind an account to a session. The caller must already have proved control of the account. */
  /** The session an account is bound to, if any. Never creates one. */
  async boundTo(address: string): Promise<Session | undefined> {
    if (!this.hosted) return undefined;
    const binding = await this.store.get<{ session: string }>(
      'account_sessions',
      baseAccount(address),
    );
    return binding ? this.get(binding.session) : undefined;
  }

  async claim(session: Session, address: string): Promise<void> {
    const account = baseAccount(address);
    if (!StrKey.isValidEd25519PublicKey(account) && !StrKey.isValidContract(account)) {
      throw new Error('not a G... or C... account');
    }
    if (!session.accounts.includes(account)) session.accounts.push(account);
    await this.save(session);
    await this.store.put('account_sessions', account, session.id, { session: session.id });
  }

  async setScenario(session: Session, scenario: ScenarioId, timeScale?: number): Promise<Session> {
    session.config = { scenario, timeScale: timeScale ?? session.config.timeScale };
    session.probes = {};
    if (!session.runScenarios.includes(scenario)) session.runScenarios.push(scenario);
    await this.save(session);
    return session;
  }

  /** Start a fresh grading run: later reports only look at what happens from now on. */
  async startRun(session: Session): Promise<Session> {
    session.runStartedAt = Date.now();
    session.probes = {};
    session.runScenarios = [session.config.scenario];
    await this.save(session);
    return session;
  }

  async touch(session: Session): Promise<void> {
    if (Date.now() - session.updatedAt > 60_000) await this.save(session);
  }

  /** Delete hosted sessions idle for longer than the TTL. */
  async purge(ttlMs: number): Promise<string[]> {
    const removed = await this.store.purgeSessions(Date.now() - ttlMs, [LOCAL_SESSION]);
    for (const id of removed) this.cache.delete(id);
    return removed;
  }
}
