import type { FastifyReply, FastifyRequest } from 'fastify';
import { extractBaseAddress } from '@stellar/stellar-sdk';
import type { Ctx } from './context.ts';
import { parseSubject, type SessionClaims } from './jwt.ts';
import type { Session } from './sessions.ts';

export interface RequestState {
  /** Unset only for unauthenticated requests on the hosted demo that cannot be tied to a visitor yet. */
  session?: Session;
  ip: string;
  startedAt: number;
  /** Description of a fault injected into this exchange. */
  fault?: string;
  /** Set when the request carried a JWT that had expired. */
  expiredToken?: boolean;
  retryAfterSeconds?: number;
  txId?: string;
  account?: string;
  decoded?: unknown;
}

declare module 'fastify' {
  interface FastifyRequest {
    sandbox: RequestState;
  }
  interface FastifyContextConfig {
    /** SEP endpoint: logged, graded and subject to scenario faults. */
    sep?: boolean;
    /** Logged for the inspector but never faulted (control API, hosted page API). */
    logged?: boolean;
  }
}

export class HttpError extends Error {
  readonly status: number;
  readonly body: Record<string, unknown>;
  readonly headers?: Record<string, string>;
  constructor(
    status: number,
    body: Record<string, unknown> | string,
    headers?: Record<string, string>,
  ) {
    const b = typeof body === 'string' ? { error: body } : body;
    super(typeof b.error === 'string' ? b.error : `HTTP ${status}`);
    this.status = status;
    this.body = b;
    if (headers) this.headers = headers;
  }
}

export const badRequest = (msg: string) => new HttpError(400, msg);
export const notFound = (msg = 'not found') => new HttpError(404, msg);

/** Merge query string and body (JSON, form or multipart) into one flat string map. */
export function params(req: FastifyRequest): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  const add = (src: unknown) => {
    if (!src || typeof src !== 'object') return;
    for (const [k, v] of Object.entries(src as Record<string, unknown>)) {
      if (v === undefined || v === null) continue;
      if (typeof v === 'string') out[k] = v;
      else if (typeof v === 'number' || typeof v === 'boolean') out[k] = String(v);
    }
  };
  add(req.query);
  add(req.body);
  return out;
}

export interface Authenticated {
  claims: SessionClaims;
  /** Account as authenticated: G..., M... or C... */
  account: string;
  /** Base account: G... or C... */
  base: string;
  memo?: string;
}

/**
 * Require a valid session JWT. Answers 403 with SEP-24's {"type":"authentication_required"}
 * and the "error" message that SEP-12 and SEP-38 error bodies carry, when the token is
 * missing, invalid or expired.
 */
export async function authenticate(ctx: Ctx, req: FastifyRequest): Promise<Authenticated> {
  const r = await ctx.jwt.verify(req.headers.authorization);
  if (!r.ok) {
    if (r.reason === 'expired') req.sandbox.expiredToken = true;
    throw new HttpError(403, {
      type: 'authentication_required',
      error:
        r.reason === 'expired'
          ? 'The session token has expired. Log in again.'
          : 'Log in with SEP-10 or SEP-45 and send the token as Authorization: Bearer <token>.',
    });
  }
  const { account, memo } = parseSubject(r.claims.sub);
  const base = extractBaseAddress(account);
  req.sandbox.account = base;
  return { claims: r.claims, account, base, ...(memo ? { memo } : {}) };
}

export function sendError(reply: FastifyReply, e: HttpError): FastifyReply {
  if (e.headers) for (const [k, v] of Object.entries(e.headers)) reply.header(k, v);
  return reply.code(e.status).send(e.body);
}

/** The session of a request that must have one (anything with an account or a token). */
export function sessionOf(req: FastifyRequest): Session {
  const s = req.sandbox.session;
  if (!s)
    throw new HttpError(
      400,
      'cannot tell which sandbox session this request belongs to: pass account or log in first',
    );
  return s;
}
