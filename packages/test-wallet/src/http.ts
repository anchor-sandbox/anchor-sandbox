import type { Mistake } from './mistakes.ts';

export class AnchorError extends Error {
  readonly status: number;
  readonly body: unknown;
  constructor(status: number, body: unknown, message?: string) {
    const msg =
      message ??
      (body &&
      typeof body === 'object' &&
      'error' in body &&
      typeof (body as { error: unknown }).error === 'string'
        ? (body as { error: string }).error
        : `HTTP ${status}`);
    super(msg);
    this.name = 'AnchorError';
    this.status = status;
    this.body = body;
  }
}

export interface HttpOptions {
  fetch: typeof fetch;
  mistakes: ReadonlySet<Mistake>;
  log: (msg: string) => void;
  /** Called when a request is refused for an expired token; returns a fresh token. */
  relogin?: () => Promise<string>;
  maxAttempts?: number;
}

export interface RequestInit2 {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  token?: string;
  json?: unknown;
  form?: Record<string, string>;
  /** Retrying is safe (GET, or POST that creates nothing). */
  idempotent?: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The wallet's HTTP client. It behaves like a careful wallet: honours Retry-After, retries
 * idempotent requests on 5xx and unparsable bodies with backoff, and logs in again when the
 * token expires. Mistakes switch individual behaviours off.
 */
export class Http {
  private readonly o: HttpOptions;
  constructor(o: HttpOptions) {
    this.o = o;
  }

  async request<T>(url: string, init: RequestInit2 = {}): Promise<T> {
    const method = init.method ?? 'GET';
    const idempotent = init.idempotent ?? method === 'GET';
    const max = this.o.maxAttempts ?? 8;
    let token = init.token;
    let expiredRetries = 0;
    let lastError: unknown;
    for (let attempt = 1; attempt <= max; attempt++) {
      const headers: Record<string, string> = { accept: 'application/json' };
      let body: string | undefined;
      if (token) headers.authorization = `Bearer ${token}`;
      if (init.json !== undefined) {
        headers['content-type'] = 'application/json';
        body = JSON.stringify(init.json);
      } else if (init.form) {
        headers['content-type'] = 'application/x-www-form-urlencoded';
        body = new URLSearchParams(init.form).toString();
      }
      let res: Response;
      try {
        res = await this.o.fetch(url, { method, headers, ...(body !== undefined ? { body } : {}) });
      } catch (e) {
        lastError = e;
        if (!idempotent) throw e;
        await sleep(backoff(attempt));
        continue;
      }
      const text = await res.text();
      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('retry-after') ?? '1');
        lastError = new AnchorError(429, safeJson(text));
        if (this.o.mistakes.has('ignore_retry_after')) {
          this.o.log(`429 from ${url}; retrying immediately (ignore_retry_after)`);
          continue;
        }
        this.o.log(`429 from ${url}; waiting ${retryAfter}s as Retry-After asks`);
        await sleep(Math.max(1, retryAfter) * 1000 + 100);
        continue;
      }
      if (res.status >= 500) {
        lastError = new AnchorError(res.status, safeJson(text));
        if (!idempotent) throw lastError;
        this.o.log(`${res.status} from ${url}; retrying (attempt ${attempt})`);
        await sleep(backoff(attempt));
        continue;
      }
      const parsed = text.length ? safeJson(text) : undefined;
      if (text.length && parsed === UNPARSABLE) {
        lastError = new AnchorError(res.status, text, `unparsable response from ${url}`);
        if (!idempotent) throw lastError;
        this.o.log(`unparsable body from ${url}; keeping last known state and retrying`);
        await sleep(backoff(attempt));
        continue;
      }
      if (res.status === 403 && isAuthRequired(parsed) && token) {
        if (this.o.mistakes.has('reuse_expired_token') && expiredRetries < 3) {
          expiredRetries++;
          this.o.log(`403 from ${url}; retrying with the same token (reuse_expired_token)`);
          continue;
        }
        if (this.o.relogin && !this.o.mistakes.has('reuse_expired_token')) {
          this.o.log(`token refused by ${url}; logging in again`);
          token = await this.o.relogin();
          continue;
        }
      }
      if (res.status >= 400) throw new AnchorError(res.status, parsed);
      return parsed as T;
    }
    throw lastError instanceof Error ? lastError : new Error(`giving up on ${url}`);
  }
}

const UNPARSABLE = Symbol('unparsable');

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return UNPARSABLE;
  }
}

function isAuthRequired(body: unknown): boolean {
  return (
    !!body &&
    typeof body === 'object' &&
    (body as { type?: unknown }).type === 'authentication_required'
  );
}

function backoff(attempt: number): number {
  return Math.min(4000, 250 * 2 ** (attempt - 1));
}
