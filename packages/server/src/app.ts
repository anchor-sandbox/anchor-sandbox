import { randomUUID } from 'node:crypto';
import cors from '@fastify/cors';
import formbody from '@fastify/formbody';
import multipart from '@fastify/multipart';
import type { Observation } from '@anchor-sandbox/engine';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { Ctx } from './context.ts';
import { Faults, IpLimiter } from './faults.ts';
import { HttpError, sendError } from './http.ts';
import { redactHeaders, truncate, type HttpLogEntry } from './recorder.ts';
import type { Session } from './sessions.ts';
import { findWebDir, webHandler } from './web.ts';
import { controlRoutes } from './routes/control.ts';
import { interactiveRoutes } from './routes/interactive.ts';
import { reportRoutes } from './routes/reports.ts';
import { sep10Routes } from './routes/sep10.ts';
import { sep12Routes } from './routes/sep12.ts';
import { sep24Routes } from './routes/sep24.ts';
import { sep45Routes } from './routes/sep45.ts';
import { sep38Routes } from './routes/sep38.ts';
import { tomlRoutes } from './routes/toml.ts';

interface Buffered {
  at: number;
  entry: HttpLogEntry;
  obs?: Observation;
}

export interface AppExtras {
  faults: Faults;
}

/** Ties unauthenticated requests on the hosted demo to the visitor once their IP logs in. */
class IpBinder {
  private readonly bindings = new Map<string, { session: string; at: number }>();
  private readonly buffers = new Map<string, Buffered[]>();
  private static readonly TTL = 5 * 60_000;

  sessionFor(ip: string): string | undefined {
    const b = this.bindings.get(ip);
    if (!b || Date.now() - b.at > IpBinder.TTL) return undefined;
    return b.session;
  }

  bind(ip: string, session: string): Buffered[] {
    this.bindings.set(ip, { session, at: Date.now() });
    const buf = this.buffers.get(ip) ?? [];
    this.buffers.delete(ip);
    return buf.filter((b) => Date.now() - b.at < IpBinder.TTL);
  }

  buffer(ip: string, item: Buffered): void {
    const list = this.buffers.get(ip) ?? [];
    list.push(item);
    while (list.length > 50) list.shift();
    this.buffers.set(ip, list);
    if (this.buffers.size > 10_000) this.buffers.clear();
  }
}

export async function buildApp(ctx: Ctx): Promise<{ app: FastifyInstance; extras: AppExtras }> {
  const app = Fastify({
    logger: ctx.config.logLevel === 'debug' ? { level: 'debug' } : false,
    // Trust exactly the configured number of proxy hops. A hop count alone is ignored by
    // Fastify, and `true` would take the client-supplied leftmost X-Forwarded-For entry.
    ...(ctx.config.trustProxyHops > 0
      ? { trustProxy: (_addr: string, hop: number) => hop < ctx.config.trustProxyHops }
      : {}),
    bodyLimit: 1024 * 1024,
  });
  const faults = new Faults();
  const limiter = new IpLimiter(ctx.config.limits.requestsPerMinute);
  const binder = new IpBinder();

  await app.register(cors, {
    origin: '*',
    exposedHeaders: ['Retry-After'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Sandbox-Session', 'X-Sandbox-Token'],
  });
  await app.register(formbody);
  await app.register(multipart, {
    attachFieldsToBody: 'keyValues',
    limits: { fileSize: 2 * 1024 * 1024, files: 5 },
  });

  app.decorateRequest('sandbox', null as never);

  async function resolveSession(req: FastifyRequest): Promise<Session | undefined> {
    if (!ctx.sessions.isHosted) return ctx.sessions.local();
    const auth = req.headers.authorization;
    if (auth) {
      const v = await ctx.jwt.verify(auth);
      // The account's binding wins over the token's sid: a wallet that logged in before the
      // visitor claimed its account in the inspector follows the account to that session.
      const sub = v.ok ? v.claims.sub : v.claims?.sub;
      const account = typeof sub === 'string' ? sub.split(':')[0] : undefined;
      if (account) {
        const bound = await ctx.sessions.boundTo(account);
        if (bound) return bound;
      }
      const sid = v.ok ? v.claims.sid : v.claims?.sid;
      if (sid) {
        const s = await ctx.sessions.get(sid);
        if (s) return s;
      }
    }
    const q = {
      ...((req.query as Record<string, unknown>) ?? {}),
      ...((req.body as Record<string, unknown>) ?? {}),
    };
    const sid = req.headers['x-sandbox-session'];
    if (typeof sid === 'string') {
      const s = await ctx.sessions.get(sid);
      if (s && ctx.sessions.checkToken(s, req.headers['x-sandbox-token'] as string | undefined))
        return s;
    }
    if (
      typeof q.account === 'string' &&
      q.account.length > 0 &&
      /^[GMC][A-Z2-7]{55,68}$/.test(q.account)
    ) {
      return ctx.sessions.forAccount(q.account);
    }
    const bound = binder.sessionFor(req.ip);
    return bound ? ctx.sessions.get(bound) : undefined;
  }

  app.addHook('onRequest', async (req, reply) => {
    req.sandbox = { ip: req.ip, startedAt: Date.now() };
    if (ctx.config.hosted && !limiter.check(req.ip)) {
      req.sandbox.fault = 'hosted rate limit';
      return reply
        .code(429)
        .header('retry-after', '60')
        .send({ error: 'Too many requests from your address. Try again in a minute.' });
    }
  });

  app.addHook('preHandler', async (req) => {
    const s = await resolveSession(req);
    if (s) {
      req.sandbox.session = s;
      await ctx.sessions.touch(s);
      if (
        ctx.sessions.isHosted &&
        (req.headers.authorization || (req.query as Record<string, unknown>)?.account)
      ) {
        for (const b of binder.bind(req.ip, s.id)) {
          await ctx.recorder.http(s.id, b.entry);
          if (b.obs) await ctx.recorder.observe(s.id, b.obs);
        }
      }
    }
    if (req.routeOptions.config.sep && req.sandbox.session) {
      await faults.apply(req, req.sandbox.session);
    }
  });

  app.addHook('onSend', async (req, reply, payload) => {
    const st = req.sandbox;
    if (!st) return payload;
    let body =
      typeof payload === 'string'
        ? payload
        : Buffer.isBuffer(payload)
          ? payload.toString('utf8')
          : undefined;
    if (
      req.routeOptions.url === '/sep24/transaction' &&
      reply.statusCode === 200 &&
      st.session &&
      body &&
      faults.shouldMalform(st.session)
    ) {
      st.fault = 'malformed body';
      body = body.slice(0, Math.max(1, Math.floor(body.length / 2)));
      (st as RequestStateWithBody).responseBody = body;
      return body;
    }
    (st as RequestStateWithBody).responseBody = body;
    return payload;
  });

  app.addHook('onResponse', async (req, reply) => {
    const st = req.sandbox as RequestStateWithBody | undefined;
    if (!st) return;
    const cfg = req.routeOptions.config;
    if (!cfg.sep && !cfg.logged) return;
    const route = req.routeOptions.url ?? new URL(req.url, 'http://x').pathname;
    const at = st.startedAt;
    const entry: HttpLogEntry = {
      id: randomUUID(),
      at,
      durationMs: Date.now() - at,
      method: req.method,
      url: req.url,
      route,
      status: reply.statusCode,
      client: `ip:${st.ip}`,
      requestHeaders: redactHeaders(req.headers as Record<string, unknown>),
      ...(req.body !== undefined
        ? {
            requestBody: truncate(
              typeof req.body === 'string' ? req.body : JSON.stringify(req.body),
            ),
          }
        : {}),
      responseHeaders: redactHeaders(reply.getHeaders() as Record<string, unknown>),
      ...(st.responseBody !== undefined ? { responseBody: truncate(st.responseBody) } : {}),
      ...(st.decoded !== undefined ? { decoded: st.decoded } : {}),
      ...(st.fault ? { fault: st.fault } : {}),
    };
    const obs: Observation | undefined = cfg.sep
      ? {
          type: 'request',
          at,
          method: req.method,
          route,
          status: reply.statusCode,
          client: `ip:${st.ip}`,
          ...(st.account ? { account: st.account } : {}),
          ...(st.txId ? { txId: st.txId } : {}),
          ...(st.expiredToken ? { expiredToken: true } : {}),
          ...(st.retryAfterSeconds !== undefined && reply.statusCode === 429
            ? { retryAfterSeconds: st.retryAfterSeconds }
            : {}),
        }
      : undefined;
    if (st.session) {
      await ctx.recorder.http(st.session.id, entry);
      if (obs) await ctx.recorder.observe(st.session.id, obs);
    } else if (ctx.sessions.isHosted) {
      binder.buffer(st.ip, { at, entry, ...(obs ? { obs } : {}) });
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return sendError(reply, err);
    const e = err as { statusCode?: number; message: string; validation?: unknown };
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      return reply.code(e.statusCode).send({ error: e.message });
    }
    req.log.error(err);
    return reply
      .code(500)
      .send({ error: 'internal error in the sandbox (not a scenario): see the server log' });
  });

  const webDir = findWebDir(ctx.config.webDir);
  const web = webDir ? webHandler(webDir) : undefined;
  app.setNotFoundHandler(async (req, reply) => {
    if (web && (await web(req, reply))) return reply;
    return reply.code(404).send({ error: `no route ${req.method} ${req.url.split('?')[0]}` });
  });

  app.get('/health', async () => ({ ok: true, mode: ctx.config.mode }));

  await tomlRoutes(app, ctx);
  await sep10Routes(app, ctx);
  await sep45Routes(app, ctx);
  await sep12Routes(app, ctx);
  await sep24Routes(app, ctx);
  await sep38Routes(app, ctx);
  await interactiveRoutes(app, ctx);
  await controlRoutes(app, ctx);
  await reportRoutes(app, ctx);

  return { app, extras: { faults } };
}

type RequestStateWithBody = FastifyRequest['sandbox'] & { responseBody?: string };
