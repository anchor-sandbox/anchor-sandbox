import { StrKey } from '@stellar/stellar-sdk';
import type { FastifyInstance } from 'fastify';
import { fetchClientSigningKey } from '../client-domain.ts';
import { isLocalDomain } from '../config.ts';
import type { Ctx } from '../context.ts';
import { HttpError, badRequest, params, sessionOf } from '../http.ts';
import { buildSep45Challenge, decodeEntries, viewEntry, type EntryView } from '../sep45.ts';
import { issueToken, nextVariant, type ChallengeRecord } from './sep10.ts';

interface Sep45Record extends ChallengeRecord {
  contractId: string;
  serverEntryXdr: string;
  argsXdr?: string;
  expirationLedger: number;
}

export function sep45Enabled(ctx: Ctx): boolean {
  return Boolean(ctx.webAuthContractId && ctx.sep45Verifier);
}

export async function sep45Routes(app: FastifyInstance, ctx: Ctx): Promise<void> {
  const local = isLocalDomain(ctx.config.homeDomain);
  const unavailable = () =>
    new HttpError(
      404,
      'SEP-45 is not available: it needs testnet mode (offline mode cannot run the web auth contract)',
    );

  app.get('/auth/contracts', { config: { sep: true } }, async (req) => {
    if (!sep45Enabled(ctx)) throw unavailable();
    const q = params(req);
    if (!q.account) throw badRequest('account is required');
    if (!StrKey.isValidContract(q.account))
      throw badRequest(
        'account must be a contract address (C...); use /auth for G... and M... accounts',
      );
    if (q.home_domain && q.home_domain !== ctx.config.homeDomain)
      throw badRequest(`home_domain must be ${ctx.config.homeDomain}`);
    const session = sessionOf(req);
    let clientDomainAccount: string | undefined;
    if (q.client_domain) {
      try {
        clientDomainAccount = await fetchClientSigningKey(q.client_domain, local);
      } catch (e) {
        throw badRequest(`could not verify client_domain: ${(e as Error).message}`);
      }
    }
    const variant = await nextVariant(ctx, session, '45', q.account);
    const built = await buildSep45Challenge({
      server: ctx.keys.signing,
      account: q.account,
      contractId: ctx.webAuthContractId,
      homeDomain: ctx.config.homeDomain,
      webAuthDomain: ctx.config.homeDomain,
      passphrase: ctx.config.networkPassphrase,
      latestLedger: await ctx.sep45Verifier!.latestLedger(),
      variant,
      ...(q.client_domain && clientDomainAccount
        ? { clientDomain: q.client_domain, clientDomainAccount }
        : {}),
    });
    const now = Date.now();
    const record: Sep45Record = {
      id: built.nonce,
      sep: '45',
      account: q.account,
      variant,
      issuedAt: now,
      expiresAt: now + 300_000,
      contractId: built.contractId,
      serverEntryXdr: built.serverEntryXdr,
      expirationLedger: built.expirationLedger,
      ...(q.client_domain && clientDomainAccount
        ? { clientDomain: q.client_domain, clientDomainAccount }
        : {}),
    };
    await ctx.store.put('challenges', `45:${built.nonce}`, session.id, record);
    await ctx.recorder.observe(session.id, {
      type: 'challenge',
      at: now,
      sep: '45',
      account: q.account,
      challengeId: built.nonce,
      variant,
    });
    req.sandbox.account = q.account;
    req.sandbox.decoded = {
      challenge: {
        sep: '45',
        id: built.nonce,
        variant,
        account: q.account,
        contract: built.contractId,
        args: built.args,
        expirationLedger: built.expirationLedger,
      },
    };
    return { authorization_entries: built.xdr, network_passphrase: built.networkPassphrase };
  });

  app.post('/auth/contracts', { config: { sep: true } }, async (req) => {
    if (!sep45Enabled(ctx)) throw unavailable();
    const p = params(req);
    if (!p.authorization_entries) throw badRequest('authorization_entries is required');
    const session = sessionOf(req);
    let views: EntryView[];
    let entries;
    try {
      entries = decodeEntries(p.authorization_entries);
      views = entries.map(viewEntry);
    } catch {
      throw badRequest('authorization_entries is not XDR-encoded SorobanAuthorizationEntries');
    }
    if (views.length === 0) throw badRequest('authorization_entries is empty');
    const nonce = views[0]!.args?.nonce;
    const record = nonce
      ? await ctx.store.get<Sep45Record>('challenges', `45:${nonce}`)
      : undefined;
    if (!record)
      throw badRequest(
        'unknown challenge (no matching nonce): request a new one from GET /auth/contracts',
      );
    req.sandbox.account = record.account;

    const reject = async (reason: string, variant = record.variant): Promise<never> => {
      await ctx.recorder.observe(session.id, {
        type: 'challenge_submitted',
        at: Date.now(),
        sep: '45',
        account: record.account,
        challengeId: record.id,
        variant,
        accepted: false,
        reason,
      });
      throw badRequest(reason);
    };

    if (record.variant !== 'valid') {
      req.sandbox.decoded = { submitted: { sep: '45', id: record.id, variant: record.variant } };
      return reject(
        `this challenge was a deliberately invalid probe (${record.variant.replace(/_/g, ' ')}); a correct wallet refuses to sign it`,
      );
    }
    if (Date.now() > record.expiresAt) return reject('challenge has expired: request a new one');

    // SEP-45 "Token": contract, function and identical arguments in every entry.
    for (const v of views) {
      if (v.contractId !== ctx.webAuthContractId)
        return reject('an entry does not invoke WEB_AUTH_CONTRACT_ID');
      if (v.functionName !== 'web_auth_verify')
        return reject('an entry does not call web_auth_verify');
      if (v.subInvocations !== 0) return reject('an entry has sub-invocations');
      if (!v.args || v.argsXdr !== views[0]!.argsXdr)
        return reject('the arguments differ between entries');
    }
    const args = views[0]!.args!;
    if (args.account !== record.account) return reject('account does not match the challenge');
    if (args.home_domain !== ctx.config.homeDomain) return reject('home_domain does not match');
    if (args.web_auth_domain !== ctx.config.homeDomain)
      return reject('web_auth_domain does not match');
    if (args.web_auth_domain_account !== ctx.keys.signing.publicKey())
      return reject('web_auth_domain_account is not the SIGNING_KEY');
    if ('client_domain' in args !== 'client_domain_account' in args)
      return reject('client_domain and client_domain_account must come together');
    if ((args.client_domain_account ?? undefined) !== (record.clientDomainAccount ?? undefined))
      return reject('client_domain_account does not match the challenge');

    const server = entries.find((e, i) => views[i]!.address === ctx.keys.signing.publicKey());
    if (!server || server.toXdr('base64') !== record.serverEntryXdr)
      return reject('the server entry is missing or was changed');
    const clientIdx = views.findIndex((v) => v.address === record.account);
    if (clientIdx < 0) return reject('there is no entry for the client account');
    if (args.client_domain_account && !views.some((v) => v.address === args.client_domain_account))
      return reject('there is no entry for the client domain account');

    const latest = await ctx.sep45Verifier!.latestLedger();
    const clientExpiry = views[clientIdx]!.signatureExpirationLedger ?? 0;
    if (clientExpiry < latest)
      return reject(`the client signature expired at ledger ${clientExpiry} (latest is ${latest})`);
    if (clientExpiry > latest + 17_280)
      return reject('the client signature expiration ledger is more than a day ahead');

    const result = await ctx.sep45Verifier!.verify({
      contractId: ctx.webAuthContractId,
      args,
      entries,
    });
    if (!result.ok)
      return reject(`the signed entries do not authorize web_auth_verify: ${result.reason}`);

    const fresh = await ctx.store.insertOnce('used_challenges', `45:${record.id}`, session.id, {
      at: Date.now(),
    });
    if (!fresh) return reject('this challenge has already been used: request a new one');

    await ctx.recorder.observe(session.id, {
      type: 'challenge_submitted',
      at: Date.now(),
      sep: '45',
      account: record.account,
      challengeId: record.id,
      variant: 'valid',
      accepted: true,
    });
    const token = await issueToken(ctx, req, {
      sep: '45',
      sub: record.account,
      account: record.account,
      jti: record.id,
      endpoint: '/auth/contracts',
      ...(args.client_domain ? { clientDomain: args.client_domain } : {}),
    });
    req.sandbox.decoded = {
      token: {
        sub: record.account,
        sep: '45',
        credentialTypes: views.map((v) => v.credentialType),
      },
    };
    return { token };
  });
}
