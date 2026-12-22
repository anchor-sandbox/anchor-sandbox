import { getScenario, scaled } from '@anchor-sandbox/engine';
import type { FastifyRequest } from 'fastify';
import { HttpError } from './http.ts';
import type { Session } from './sessions.ts';

interface Window {
  start: number;
  count: number;
  blockedUntil: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Scenario-driven transport faults: rate limiting, latency, random 5xx, malformed bodies. */
export class Faults {
  private readonly windows = new Map<string, Window>();
  private readonly malformedToggle = new Map<string, number>();
  private readonly random: () => number;

  constructor(random: () => number = Math.random) {
    this.random = random;
  }

  async apply(req: FastifyRequest, session: Session): Promise<void> {
    const t = getScenario(session.config.scenario).transport;
    if (!t) return;
    const now = Date.now();
    if (t.rateLimit) {
      const key = `${session.id}|${req.sandbox.ip}`;
      let w = this.windows.get(key);
      if (!w || now - w.start > t.rateLimit.windowSeconds * 1000) {
        w = { start: now, count: 0, blockedUntil: w?.blockedUntil ?? 0 };
        this.windows.set(key, w);
      }
      w.count++;
      if (now < w.blockedUntil || w.count > t.rateLimit.requests) {
        if (now >= w.blockedUntil) w.blockedUntil = now + t.rateLimit.retryAfterSeconds * 1000;
        const retry = Math.max(1, Math.ceil((w.blockedUntil - now) / 1000));
        req.sandbox.fault = 'rate_limited';
        req.sandbox.retryAfterSeconds = retry;
        throw new HttpError(
          429,
          { error: `Too many requests (scenario rate_limited). Retry after ${retry} seconds.` },
          { 'retry-after': String(retry) },
        );
      }
    }
    if (t.latencyMs) {
      const [lo, hi] = t.latencyMs;
      const ms = scaled(lo + Math.floor(this.random() * (hi - lo + 1)), session.config);
      req.sandbox.fault = `latency ${ms} ms`;
      await sleep(ms);
    }
    if (t.errorRate && this.random() < t.errorRate) {
      const status = this.random() < 0.5 ? 500 : 503;
      req.sandbox.fault = `injected ${status}`;
      throw new HttpError(status, {
        error: `Injected server error (scenario random_errors). Retry later.`,
      });
    }
  }

  /** For the malformed_response scenario: break every other GET /transaction body. */
  shouldMalform(session: Session): boolean {
    if (!getScenario(session.config.scenario).transport?.malformedTransaction) return false;
    const n = (this.malformedToggle.get(session.id) ?? 0) + 1;
    this.malformedToggle.set(session.id, n);
    return n % 2 === 0;
  }
}

/** Per-IP limiter for the hosted demo, independent of scenarios. */
export class IpLimiter {
  private readonly hits = new Map<string, { start: number; count: number }>();
  private readonly perMinute: number;
  constructor(perMinute: number) {
    this.perMinute = perMinute;
  }
  check(ip: string): boolean {
    const now = Date.now();
    const h = this.hits.get(ip);
    if (!h || now - h.start > 60_000) {
      this.hits.set(ip, { start: now, count: 1 });
      if (this.hits.size > 50_000) this.hits.clear();
      return true;
    }
    h.count++;
    return h.count <= this.perMinute;
  }
}
