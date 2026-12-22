import { getScenario, type ChallengeVariant } from '@anchor-sandbox/engine';
import { extractBaseAddress } from '@stellar/stellar-sdk';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { fetchClientSigningKey } from '../client-domain.ts';
import { isLocalDomain } from '../config.ts';
import type { Ctx } from '../context.ts';
import { HttpError, badRequest, params, sessionOf } from '../http.ts';
import {
  buildChallenge,
  submittedChallengeIds,
  validateChallengeRequest,
  verifySignedChallenge,
} from '../sep10.ts';
import type { Session } from '../sessions.ts';

export const DEFAULT_TOKEN_TTL_SECONDS = 3600;

export interface ChallengeRecord {
  id: string;
  sep: '10' | '45';
  account: string;
  variant: ChallengeVariant;
  issuedAt: number;
  expiresAt: number;
  memo?: string;
  clientDomain?: string;
  clientDomainAccount?: string;
}

/** Pick the next challenge variant for an account: scenario probes first, then valid ones. */
export async function nextVariant(
  ctx: Ctx,
  session: Session,
  sep: '10' | '45',
  account: string,
): Promise<ChallengeVariant> {
  const scenario = getScenario(session.config.scenario);
  const probes = (sep === '10' ? scenario.auth?.sep10Probes : scenario.auth?.sep45Probes) ?? [];
  const key = `${sep}:${account}`;
  const served = session.probes[key] ?? 0;
  if (served < probes.length) {
    session.probes[key] = served + 1;
    await ctx.sessions.save(session);
    return probes[served]!;
  }
  // wrong_network keeps serving wrong-network challenges for the whole scenario.
  if (probes.length > 0 && probes.every((p) => p === 'wrong_network')) return 'wrong_network';
  return 'valid';
}

export function tokenTtl(session: Session): number {
  const ttl = getScenario(session.config.scenario).auth?.tokenTtlSeconds;
  if (ttl === undefined) return DEFAULT_TOKEN_TTL_SECONDS;
  // Scenario lifetimes follow timeScale like every other scenario delay (never under 2 s).
  return Math.max(2, Math.round(ttl * session.config.timeScale));
}

export async function issueToken(
  ctx: Ctx,
  req: FastifyRequest,
  input: {
    sep: '10' | '45';
    sub: string;
    account: string;
    jti: string;
    clientDomain?: string;
    endpoint: string;
  },
): Promise<string> {
  const session = sessionOf(req);
  const { token, exp } = await ctx.jwt.sign(
    {
      iss: `${ctx.config.publicUrl}${input.endpoint}`,
      sub: input.sub,
      jti: input.jti,
      sid: session.id,
      sep: input.sep,
      home_domain: ctx.config.homeDomain,
      ...(input.clientDomain ? { client_domain: input.clientDomain } : {}),
    },
    tokenTtl(session),
  );
  await ctx.recorder.observe(session.id, {
    type: 'token_issued',
    at: Date.now(),
    sep: input.sep,
    account: input.account,
    expiresAt: exp * 1000,
  });
  return token;
}

export async function sep10Routes(app: FastifyInstance, ctx: Ctx): Promise<void> {
  const local = isLocalDomain(ctx.config.homeDomain);

  app.get('/auth', { config: { sep: true } }, async (req) => {
    const q = params(req);
    const problem = validateChallengeRequest(q, ctx.config.homeDomain);
    if (problem) throw badRequest(problem);
    const account = q.account!;
    const session = sessionOf(req);

    let clientSigningKey: string | undefined;
    if (q.client_domain) {
      try {
        clientSigningKey = await fetchClientSigningKey(q.client_domain, local);
      } catch (e) {
        throw badRequest(`could not verify client_domain: ${(e as Error).message}`);
      }
    }
    const variant = await nextVariant(ctx, session, '10', extractBaseAddress(account));
    const built = buildChallenge({
      server: ctx.keys.signing,
      account,
      homeDomain: ctx.config.homeDomain,
      webAuthDomain: ctx.config.homeDomain,
      passphrase: ctx.config.networkPassphrase,
      variant,
      ...(q.memo ? { memo: q.memo } : {}),
      ...(q.client_domain && clientSigningKey
        ? { clientDomain: q.client_domain, clientSigningKey }
        : {}),
    });
    const now = Date.now();
    const record: ChallengeRecord = {
      id: built.id,
      sep: '10',
      account,
      variant,
      issuedAt: now,
      expiresAt: now + 900_000,
      ...(q.memo ? { memo: q.memo } : {}),
      ...(q.client_domain
        ? { clientDomain: q.client_domain, clientDomainAccount: clientSigningKey }
        : {}),
    };
    await ctx.store.put('challenges', built.id, session.id, record);
    await ctx.recorder.observe(session.id, {
      type: 'challenge',
      at: now,
      sep: '10',
      account,
      challengeId: built.id,
      variant,
    });
    req.sandbox.decoded = {
      challenge: {
        sep: '10',
        id: built.id,
        variant,
        account,
        memo: q.memo,
        clientDomain: q.client_domain,
      },
    };
    return { transaction: built.xdr, network_passphrase: built.networkPassphrase };
  });

  app.post('/auth', { config: { sep: true } }, async (req) => {
    const p = params(req);
    const xdr = p.transaction;
    if (!xdr) throw badRequest('transaction is required');
    const session = sessionOf(req);

    const ids = submittedChallengeIds(xdr, ctx.config.networkPassphrase);
    if (ids.length === 0) throw badRequest('transaction is not a valid XDR transaction envelope');
    let record: ChallengeRecord | undefined;
    for (const id of ids) {
      record = await ctx.store.get<ChallengeRecord>('challenges', id);
      if (record) break;
    }
    if (!record || record.sep !== '10')
      throw badRequest('unknown challenge: request a new one from GET /auth');

    if (record.variant !== 'valid') {
      await ctx.recorder.observe(session.id, {
        type: 'challenge_submitted',
        at: Date.now(),
        sep: '10',
        account: record.account,
        challengeId: record.id,
        variant: record.variant,
        accepted: false,
        reason: 'deliberately invalid probe challenge',
      });
      req.sandbox.decoded = { submitted: { sep: '10', id: record.id, variant: record.variant } };
      throw badRequest(
        `this challenge was a deliberately invalid probe (${record.variant.replace(/_/g, ' ')}); a correct wallet refuses to sign it`,
      );
    }
    if (Date.now() > record.expiresAt) throw badRequest('challenge has expired: request a new one');

    let verified;
    try {
      const accountInfo = await ctx.chain.getAccount(extractBaseAddress(record.account));
      verified = verifySignedChallenge({
        xdr,
        serverAccount: ctx.keys.signing.publicKey(),
        passphrase: ctx.config.networkPassphrase,
        homeDomain: ctx.config.homeDomain,
        webAuthDomain: ctx.config.homeDomain,
        accountInfo,
      });
    } catch (e) {
      await ctx.recorder.observe(session.id, {
        type: 'challenge_submitted',
        at: Date.now(),
        sep: '10',
        account: record.account,
        challengeId: record.id,
        variant: 'valid',
        accepted: false,
        reason: (e as Error).message,
      });
      throw badRequest(`invalid challenge: ${(e as Error).message}`);
    }
    // One token per challenge (SEP-10 Token); insertOnce makes replays fail even under races.
    const fresh = await ctx.store.insertOnce('used_challenges', record.id, session.id, {
      at: Date.now(),
    });
    if (!fresh) throw badRequest('this challenge has already been used: request a new one');

    await ctx.recorder.observe(session.id, {
      type: 'challenge_submitted',
      at: Date.now(),
      sep: '10',
      account: record.account,
      challengeId: record.id,
      variant: 'valid',
      accepted: true,
    });
    const sub = verified.memo ? `${verified.account}:${verified.memo}` : verified.account;
    const token = await issueToken(ctx, req, {
      sep: '10',
      sub,
      account: verified.account,
      jti: record.id,
      endpoint: '/auth',
      ...(verified.clientDomain ? { clientDomain: verified.clientDomain } : {}),
    });
    req.sandbox.decoded = {
      token: { sub, signers: verified.signers, clientDomain: verified.clientDomain },
    };
    return { token };
  });
}

export { HttpError };
