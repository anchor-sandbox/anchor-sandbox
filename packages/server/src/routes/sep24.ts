import { AMOUNT_LIMITS, isDecimalString, resolveTransferScenario } from '@anchor-sandbox/engine';
import { StrKey, extractBaseAddress } from '@stellar/stellar-sdk';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Ctx } from '../context.ts';
import {
  authenticate,
  badRequest,
  notFound,
  params,
  sessionOf,
  type Authenticated,
} from '../http.ts';
import { FEE_FIXED, FEE_RATE, type Quote } from '../processor.ts';
import { newInteractiveToken, newTxId, toSep24, type Tx } from '../transactions.ts';

const INTERACTIVE_URL_TTL_MS = 30 * 60_000;

export function ownsTx(tx: Tx, auth: Authenticated): boolean {
  return tx.account === auth.account && (tx.jwtMemo ?? undefined) === (auth.memo ?? undefined);
}

function isStellarAddress(a: string): boolean {
  return (
    StrKey.isValidEd25519PublicKey(a) ||
    StrKey.isValidMed25519PublicKey(a) ||
    StrKey.isValidContract(a)
  );
}

function checkMemo(
  memo: string | undefined,
  type: string | undefined,
): { memo?: string; type?: 'id' | 'text' | 'hash' } {
  if (memo === undefined || memo === '') {
    if (type) throw badRequest('memo_type was given without memo');
    return {};
  }
  const t = (type ?? 'text') as 'id' | 'text' | 'hash';
  if (t === 'id') {
    if (!/^\d{1,20}$/.test(memo) || BigInt(memo) > 18446744073709551615n)
      throw badRequest('memo of type id must be an unsigned 64-bit integer');
  } else if (t === 'text') {
    if (Buffer.byteLength(memo, 'utf8') > 28)
      throw badRequest('memo of type text must be at most 28 bytes');
  } else if (t === 'hash') {
    const b = Buffer.from(memo, 'base64');
    if (b.length !== 32 || b.toString('base64') !== memo)
      throw badRequest('memo of type hash must be 32 bytes, base64-encoded');
  } else {
    throw badRequest('memo_type must be id, text or hash');
  }
  return { memo, type: t };
}

export async function loadQuote(
  ctx: Ctx,
  quoteId: string,
  auth: Authenticated,
  kind: 'deposit' | 'withdrawal',
): Promise<Quote> {
  const q = await ctx.store.get<Quote>('quotes', quoteId);
  if (!q || q.account !== auth.account)
    throw badRequest(`quote ${quoteId} was not found for this account`);
  if (q.context !== 'sep24') throw badRequest('the quote was not requested with context=sep24');
  if (Date.parse(q.expires_at) <= Date.now())
    throw badRequest(`quote ${quoteId} expired at ${q.expires_at}`);
  const sbxSide = kind === 'deposit' ? q.buy_asset : q.sell_asset;
  if (sbxSide !== ctx.sbx.id)
    throw badRequest(`a ${kind} quote must ${kind === 'deposit' ? 'buy' : 'sell'} ${ctx.sbx.id}`);
  return q;
}

export async function sep24Routes(app: FastifyInstance, ctx: Ctx): Promise<void> {
  const assetInfo = {
    enabled: true,
    min_amount: Number(AMOUNT_LIMITS.min),
    max_amount: Number(AMOUNT_LIMITS.max),
    fee_fixed: Number(FEE_FIXED),
    fee_percent: Number(FEE_RATE) * 100,
  };

  app.get('/sep24/info', { config: { sep: true } }, async () => ({
    deposit: { SBX: assetInfo },
    withdraw: { SBX: assetInfo },
    fee: {
      enabled: false,
      description: 'Fees are shown in /info and in each transaction (fee_details).',
    },
    features: { account_creation: ctx.config.mode === 'testnet', claimable_balances: false },
  }));

  async function start(req: FastifyRequest, kind: 'deposit' | 'withdrawal') {
    const auth = await authenticate(ctx, req);
    const p = params(req);
    const session = sessionOf(req);
    if (!p.asset_code) throw badRequest('asset_code is required');
    if (p.asset_code !== 'SBX')
      throw badRequest(`asset ${p.asset_code} is not supported; this sandbox only offers SBX`);
    if (p.asset_issuer && p.asset_issuer !== ctx.sbx.issuer)
      throw badRequest(`asset_issuer must be ${ctx.sbx.issuer}`);
    if (
      p.amount !== undefined &&
      p.amount !== '' &&
      (!isDecimalString(p.amount) || Number(p.amount) <= 0)
    )
      throw badRequest('amount must be a positive decimal number');

    let stellarAccount = auth.account;
    if (p.account) {
      if (!isStellarAddress(p.account))
        throw badRequest('account is not a valid G..., M... or C... address');
      if (kind === 'withdrawal' && extractBaseAddress(p.account) !== auth.base)
        throw badRequest('a withdrawal must come from the authenticated account');
      stellarAccount = p.account;
    }
    let depositMemo: { memo?: string; type?: 'id' | 'text' | 'hash' } = {};
    if (kind === 'deposit') {
      depositMemo = checkMemo(p.memo, p.memo_type);
      if (!depositMemo.memo && auth.memo && stellarAccount === auth.account)
        depositMemo = { memo: auth.memo, type: 'id' };
      if (
        depositMemo.memo &&
        (StrKey.isValidContract(stellarAccount) || StrKey.isValidMed25519PublicKey(stellarAccount))
      ) {
        throw badRequest('a memo cannot be used with a C... or M... destination');
      }
    }
    if (p.on_change_callback && p.on_change_callback !== 'postMessage') {
      try {
        const u = new URL(p.on_change_callback);
        if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error();
      } catch {
        throw badRequest('on_change_callback must be an http(s) URL');
      }
    }
    const quote = p.quote_id ? await loadQuote(ctx, p.quote_id, auth, kind) : undefined;
    if (quote && p.amount && p.amount !== quote.sell_amount)
      throw badRequest(`amount must equal the quote sell_amount ${quote.sell_amount}`);

    const amount = quote ? quote.sell_amount : p.amount || undefined;
    const now = Date.now();
    const lang = p.lang && /^[a-z]{2}(-[A-Za-z]{2})?$/.test(p.lang) ? p.lang : 'en';
    const tx: Tx = {
      id: newTxId(),
      session: session.id,
      kind,
      status: 'incomplete',
      scenario: resolveTransferScenario(session.config, amount, kind).id,
      account: auth.account,
      base: auth.base,
      ...(auth.memo ? { jwtMemo: auth.memo } : {}),
      ...(auth.claims.client_domain ? { clientDomain: auth.claims.client_domain } : {}),
      assetCode: 'SBX',
      ...(amount ? { requestedAmount: amount } : {}),
      ...(quote ? { quoteId: quote.id } : {}),
      startedAt: now,
      updatedAt: now,
      stellarAccount,
      ...(depositMemo.memo
        ? { depositMemo: depositMemo.memo, depositMemoType: depositMemo.type }
        : {}),
      lang,
      interactiveToken: newInteractiveToken(),
      interactiveExpiresAt: now + INTERACTIVE_URL_TTL_MS,
      ...(p.on_change_callback ? { onChangeCallback: p.on_change_callback } : {}),
      payments: [],
      timeline: [{ at: now, from: null, to: 'incomplete', by: 'wallet' }],
      simulated: ctx.settlement.mode === 'offline',
    };
    req.sandbox.txId = tx.id;
    await ctx.processor.created(tx);
    const q = new URLSearchParams({ transaction_id: tx.id, token: tx.interactiveToken, lang });
    return {
      type: 'interactive_customer_info_needed',
      url: `${ctx.config.publicUrl}/interactive/${kind === 'deposit' ? 'deposit' : 'withdraw'}?${q.toString()}`,
      id: tx.id,
    };
  }

  app.post('/sep24/transactions/deposit/interactive', { config: { sep: true } }, (req) =>
    start(req, 'deposit'),
  );
  app.post('/sep24/transactions/withdraw/interactive', { config: { sep: true } }, (req) =>
    start(req, 'withdrawal'),
  );

  app.get('/sep24/transaction', { config: { sep: true } }, async (req) => {
    const auth = await authenticate(ctx, req);
    const p = params(req);
    const session = sessionOf(req);
    if (!p.id && !p.stellar_transaction_id && !p.external_transaction_id) {
      throw badRequest('one of id, stellar_transaction_id or external_transaction_id is required');
    }
    let tx: Tx | undefined;
    if (p.id) {
      tx = await ctx.processor.get(p.id);
    } else {
      const all = await ctx.processor.list(session.id);
      tx = all.find((t) =>
        p.stellar_transaction_id
          ? t.stellarTransactionId === p.stellar_transaction_id
          : t.externalTransactionId === p.external_transaction_id,
      );
    }
    if (!tx || !ownsTx(tx, auth)) throw notFound('transaction not found');
    req.sandbox.txId = tx.id;
    return { transaction: toSep24(tx, ctx.config.publicUrl) };
  });

  app.get('/sep24/transactions', { config: { sep: true } }, async (req) => {
    const auth = await authenticate(ctx, req);
    const p = params(req);
    const session = sessionOf(req);
    if (!p.asset_code) throw badRequest('asset_code is required');
    if (p.asset_code !== 'SBX') throw badRequest(`asset ${p.asset_code} is not supported`);
    let list = (await ctx.processor.list(session.id))
      .filter((t) => ownsTx(t, auth))
      .sort((a, b) => b.startedAt - a.startedAt);
    if (p.kind) {
      if (p.kind !== 'deposit' && p.kind !== 'withdrawal')
        throw badRequest('kind must be deposit or withdrawal');
      list = list.filter((t) => t.kind === p.kind);
    }
    if (p.no_older_than) {
      const t = Date.parse(p.no_older_than);
      if (Number.isNaN(t)) throw badRequest('no_older_than must be an ISO 8601 date');
      list = list.filter((x) => x.startedAt >= t);
    }
    if (p.paging_id) {
      const i = list.findIndex((t) => t.id === p.paging_id);
      if (i < 0) throw badRequest('paging_id is not a transaction of this account');
      list = list.slice(i + 1);
    }
    if (p.limit) {
      const n = Number(p.limit);
      if (!Number.isInteger(n) || n < 1) throw badRequest('limit must be a positive integer');
      list = list.slice(0, n);
    }
    return { transactions: list.map((t) => toSep24(t, ctx.config.publicUrl)) };
  });
}
