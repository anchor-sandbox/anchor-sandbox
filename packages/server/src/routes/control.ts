import {
  SCENARIOS,
  STATUS_DESCRIPTIONS,
  isScenarioId,
  isStatus,
  nextStatuses,
  toUnits,
  isDecimalString,
} from '@anchor-sandbox/engine';
import { StrKey } from '@stellar/stellar-sdk';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Ctx } from '../context.ts';
import { HttpError, badRequest, notFound, params } from '../http.ts';
import type { LiveEvent } from '../recorder.ts';
import type { Session } from '../sessions.ts';
import { OfflineSettlement } from '../settlement/offline.ts';
import { toSep24, type Tx } from '../transactions.ts';

/**
 * The session a control request acts on. Locally there is one session and the control API is
 * open (the server listens on 127.0.0.1 by default). On the hosted demo the request must carry
 * the session id and its secret token.
 */
export async function controlSession(ctx: Ctx, req: FastifyRequest): Promise<Session> {
  if (!ctx.sessions.isHosted) return ctx.sessions.local();
  const q = req.query as Record<string, unknown>;
  const sid =
    (req.headers['x-sandbox-session'] as string | undefined) ??
    (typeof q.session === 'string' ? q.session : undefined);
  const token =
    (req.headers['x-sandbox-token'] as string | undefined) ??
    (typeof q.token === 'string' ? q.token : undefined);
  if (!sid)
    throw new HttpError(
      401,
      'X-Sandbox-Session and X-Sandbox-Token headers are required on the hosted demo',
    );
  const s = await ctx.sessions.get(sid);
  if (!s || !ctx.sessions.checkToken(s, token))
    throw new HttpError(
      401,
      'unknown session or wrong token (sessions are deleted after 24 hours)',
    );
  req.sandbox.session = s;
  return s;
}

export function txDetail(ctx: Ctx, tx: Tx) {
  return {
    ...toSep24(tx, ctx.config.publicUrl),
    sandbox: {
      scenario: tx.scenario,
      account: tx.account,
      next: tx.next ?? null,
      allowed_next_statuses: nextStatuses(tx.kind, tx.status),
      timeline: tx.timeline.map((t) => ({ ...t, at: new Date(t.at).toISOString() })),
      payments: tx.payments,
      match_id: tx.matchId ?? null,
      interactive_url: `${ctx.config.publicUrl}/interactive/${tx.kind === 'deposit' ? 'deposit' : 'withdraw'}?transaction_id=${tx.id}&token=${tx.interactiveToken}&lang=${tx.lang}`,
    },
  };
}

export function sessionView(s: Session) {
  return {
    id: s.id,
    created_at: new Date(s.createdAt).toISOString(),
    updated_at: new Date(s.updatedAt).toISOString(),
    scenario: s.config.scenario,
    time_scale: s.config.timeScale,
    accounts: s.accounts,
    run_started_at: new Date(s.runStartedAt).toISOString(),
    run_scenarios: s.runScenarios,
  };
}

export async function controlRoutes(app: FastifyInstance, ctx: Ctx): Promise<void> {
  app.get('/control/info', async () => ({
    name: 'AnchorSandbox',
    notice: 'Sandbox, no real money. Stellar testnet, unaudited.',
    mode: ctx.config.mode,
    hosted: ctx.config.hosted,
    network_passphrase: ctx.config.networkPassphrase,
    horizon_url: ctx.config.horizonUrl,
    rpc_url: ctx.config.rpcUrl,
    home_domain: ctx.config.homeDomain,
    public_url: ctx.config.publicUrl,
    signing_key: ctx.keys.signing.publicKey(),
    distribution_account: ctx.keys.distribution.publicKey(),
    asset: {
      code: ctx.sbx.code,
      issuer: ctx.sbx.issuer,
      id: ctx.sbx.id,
      contract_id: ctx.sbx.contractId,
    },
    web_auth_contract_id: ctx.webAuthContractId || null,
    limits: ctx.config.hosted
      ? {
          session_ttl_hours: ctx.config.limits.sessionTtlHours,
          max_sbx_per_session: ctx.config.limits.maxSbxPerSession,
        }
      : null,
    statuses: STATUS_DESCRIPTIONS,
  }));

  app.get('/control/scenarios', async () => ({ scenarios: SCENARIOS }));

  app.post('/control/sessions', async () => {
    if (!ctx.sessions.isHosted) {
      const s = await ctx.sessions.local();
      return { ...sessionView(s), token: null };
    }
    const s = await ctx.sessions.create();
    return { ...sessionView(s), token: s.token };
  });

  app.get('/control/session', async (req) => sessionView(await controlSession(ctx, req)));

  /** Hosted demo: attach the account that logged in (JWT) to the visitor's session. */
  app.post('/control/session/accounts', async (req) => {
    const s = await controlSession(ctx, req);
    const v = await ctx.jwt.verify(req.headers.authorization);
    if (!v.ok)
      throw new HttpError(
        403,
        'log in with SEP-10 or SEP-45 first and send the token as Authorization: Bearer',
      );
    const sub = v.claims.sub.split(':')[0]!;
    await ctx.sessions.claim(s, sub);
    return sessionView(s);
  });

  app.put('/control/scenario', { config: { logged: true } }, async (req) => {
    const s = await controlSession(ctx, req);
    const p = params(req);
    if (!isScenarioId(p.scenario))
      throw badRequest(`unknown scenario ${p.scenario ?? ''}; GET /control/scenarios lists them`);
    let timeScale: number | undefined;
    if (p.time_scale !== undefined) {
      timeScale = Number(p.time_scale);
      if (!Number.isFinite(timeScale) || timeScale < 0.01 || timeScale > 10)
        throw badRequest('time_scale must be between 0.01 and 10');
    }
    await ctx.sessions.setScenario(s, p.scenario, timeScale);
    await ctx.recorder.note(s.id, 'scenario', {
      scenario: p.scenario,
      timeScale: s.config.timeScale,
    });
    return sessionView(s);
  });

  app.post('/control/runs', { config: { logged: true } }, async (req) => {
    const s = await controlSession(ctx, req);
    await ctx.sessions.startRun(s);
    await ctx.recorder.note(s.id, 'run_started', { scenario: s.config.scenario });
    return sessionView(s);
  });

  app.get('/control/transactions', async (req) => {
    const s = await controlSession(ctx, req);
    const txs = (await ctx.processor.list(s.id)).sort((a, b) => b.startedAt - a.startedAt);
    return { transactions: txs.map((t) => txDetail(ctx, t)) };
  });

  app.get('/control/transactions/:id', async (req) => {
    const s = await controlSession(ctx, req);
    const tx = await ctx.processor.get((req.params as { id: string }).id);
    if (!tx || tx.session !== s.id) throw notFound('transaction not found');
    return txDetail(ctx, tx);
  });

  app.post('/control/transactions/:id/advance', { config: { logged: true } }, async (req) => {
    const s = await controlSession(ctx, req);
    const tx = await ctx.processor.get((req.params as { id: string }).id);
    if (!tx || tx.session !== s.id) throw notFound('transaction not found');
    const p = params(req);
    if (!isStatus(p.status)) throw badRequest('status must be a SEP-24 status');
    const allowed = nextStatuses(tx.kind, tx.status);
    if (!allowed.includes(p.status)) {
      throw new HttpError(409, {
        error: `a ${tx.kind} cannot move from ${tx.status} to ${p.status}`,
        allowed_next_statuses: allowed,
      });
    }
    return txDetail(ctx, await ctx.processor.advance(tx.id, p.status, p.message));
  });

  /** Offline mode only: pretend a payment arrived at the distribution account. */
  app.post('/control/payments', { config: { logged: true } }, async (req) => {
    await controlSession(ctx, req);
    if (!(ctx.settlement instanceof OfflineSettlement))
      throw badRequest(
        'simulated payments exist only in offline mode; on testnet send a real SBX payment',
      );
    const p = params(req);
    if (!p.from || !(StrKey.isValidEd25519PublicKey(p.from) || StrKey.isValidContract(p.from)))
      throw badRequest('from must be a G... or C... address');
    if (!p.amount || !isDecimalString(p.amount) || Number(p.amount) <= 0)
      throw badRequest('amount must be a positive decimal');
    if (p.memo_type && !['id', 'text', 'hash'].includes(p.memo_type))
      throw badRequest('memo_type must be id, text or hash');
    const memoType = (p.memo_type ?? (p.memo ? 'id' : undefined)) as
      'id' | 'text' | 'hash' | undefined;
    const muxedId = p.muxed_id ?? (memoType === 'id' ? p.memo : undefined);
    const payment = await ctx.settlement.simulateIncoming({
      from: p.from,
      to: ctx.keys.distribution.publicKey(),
      amountUnits: toUnits(p.amount),
      ...(p.memo ? { memo: p.memo } : {}),
      ...(memoType ? { memoType } : p.muxed_id ? { memoType: 'id' as const } : {}),
      ...(muxedId ? { muxedId } : {}),
    });
    return { hash: payment.hash, simulated: true };
  });

  app.get('/control/events', async (req) => {
    const s = await controlSession(ctx, req);
    const p = params(req);
    const after = p.after ? Number(p.after) : undefined;
    const kinds = p.kinds ? p.kinds.split(',') : undefined;
    const limit = Math.min(Number(p.limit ?? 500) || 500, 2000);
    const events = await ctx.store.events(s.id, {
      ...(after !== undefined ? { afterSeq: after } : {}),
      ...(kinds ? { kinds } : {}),
      limit,
    });
    return { events };
  });

  /** Server-sent events for the inspector. */
  app.get('/control/events/stream', async (req, reply) => {
    const s = await controlSession(ctx, req);
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'access-control-allow-origin': '*',
    });
    res.write(': connected\n\n');
    const onEvent = (e: LiveEvent) => {
      if (e.session === s.id)
        res.write(`id: ${e.seq}\nevent: ${e.kind}\ndata: ${JSON.stringify(e)}\n\n`);
    };
    ctx.recorder.bus.on('event', onEvent);
    const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
    req.raw.on('close', () => {
      clearInterval(ping);
      ctx.recorder.bus.off('event', onEvent);
    });
  });
}
