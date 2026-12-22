import {
  AMOUNT_LIMITS,
  getScenario,
  isDecimalString,
  isFinal,
  STATUS_DESCRIPTIONS,
  scenarioForAmount,
} from '@anchor-sandbox/engine';
import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Ctx } from '../context.ts';
import {
  BANK_FIELDS,
  BASE_FIELDS,
  Customers,
  EXTRA_FIELDS,
  FAKE_CUSTOMER,
  missingFields,
} from '../customers.ts';
import { HttpError, badRequest, params } from '../http.ts';
import { FEE_FIXED, FEE_RATE, type Quote } from '../processor.ts';
import { toSep24, type Tx } from '../transactions.ts';

/** Same customer key as SEP-12 uses: the JWT memo, or the muxed account itself. */
function customerMemo(tx: Tx): string | undefined {
  return tx.jwtMemo ?? (tx.account.startsWith('M') ? tx.account : undefined);
}

function sameToken(a: string, b: string | undefined): boolean {
  if (!b) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * API behind the hosted interactive pages (/interactive/deposit, /interactive/withdraw).
 * Authorised by the one-transaction token in the interactive URL, never by the wallet's JWT.
 */
export async function interactiveRoutes(app: FastifyInstance, ctx: Ctx): Promise<void> {
  const customers = new Customers(ctx);

  async function load(req: FastifyRequest, opts: { allowExpiredUrl?: boolean } = {}): Promise<Tx> {
    const p = params(req);
    if (!p.transaction_id) throw badRequest('transaction_id is required');
    const tx = await ctx.processor.get(p.transaction_id);
    if (!tx || !sameToken(tx.interactiveToken, p.token))
      throw new HttpError(403, 'this link is not valid for that transaction');
    if (
      !opts.allowExpiredUrl &&
      Date.now() > tx.interactiveExpiresAt &&
      tx.status === 'incomplete'
    ) {
      throw new HttpError(
        403,
        'this interactive link has expired; start the transfer again from the wallet',
      );
    }
    req.sandbox.session = (await ctx.sessions.get(tx.session)) ?? req.sandbox.session;
    req.sandbox.txId = tx.id;
    return tx;
  }

  async function view(tx: Tx) {
    const customer = await customers.find(tx.base, customerMemo(tx));
    const c = customer ?? {
      fields: {},
      files: [],
      outcome: 'accept' as const,
      askedForMore: false,
    };
    const step =
      tx.status !== 'incomplete'
        ? 'done'
        : customer &&
            customer.outcome === 'needs_info' &&
            customer.askedForMore &&
            Object.keys(missingFields(c, tx.kind)).length > 0
          ? 'more_info'
          : 'details';
    const fields = step === 'more_info' ? EXTRA_FIELDS : { ...BASE_FIELDS, ...BANK_FIELDS };
    const quote = tx.quoteId ? await ctx.store.get<Quote>('quotes', tx.quoteId) : undefined;
    return {
      transaction: toSep24(tx, ctx.config.publicUrl),
      kind: tx.kind,
      step,
      fields,
      values: { ...(ctx.config.hosted ? FAKE_CUSTOMER : {}), ...c.fields },
      prefilled: ctx.config.hosted,
      amount: tx.requestedAmount ?? null,
      quote: quote ?? null,
      limits: { min: AMOUNT_LIMITS.min, max: AMOUNT_LIMITS.max },
      fee: { fixed: FEE_FIXED, percent: String(Number(FEE_RATE) * 100) },
      asset: { code: ctx.sbx.code, issuer: ctx.sbx.issuer, id: ctx.sbx.id },
      account: tx.stellarAccount,
      mode: ctx.config.mode,
      hosted: ctx.config.hosted,
      callback: tx.callback ?? null,
      scenario: tx.scenario,
    };
  }

  app.get('/interactive/api/transaction', { config: { logged: true } }, async (req) => {
    const tx = await load(req, { allowExpiredUrl: true });
    const p = params(req);
    if (p.callback && tx.status === 'incomplete' && tx.callback !== p.callback) {
      if (p.callback !== 'postMessage') {
        try {
          const u = new URL(p.callback);
          if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error();
        } catch {
          throw badRequest('callback must be postMessage or an http(s) URL');
        }
      }
      tx.callback = p.callback;
      await ctx.processor.save(tx);
    }
    if (p.opened === '1' && tx.status === 'incomplete') await ctx.processor.interactiveOpened(tx);
    return view(tx);
  });

  app.post('/interactive/api/submit', { config: { logged: true } }, async (req) => {
    const tx = await load(req);
    const p = params(req);
    if (tx.status !== 'incomplete') throw badRequest(`this transaction is already ${tx.status}`);
    const quote = tx.quoteId ? await ctx.store.get<Quote>('quotes', tx.quoteId) : undefined;
    const amount = quote ? quote.sell_amount : (p.amount ?? tx.requestedAmount);
    if (!amount || !isDecimalString(amount) || Number(amount) <= 0)
      throw badRequest('enter a positive amount');
    if (amount.includes('.') && amount.split('.')[1]!.length > 7)
      throw badRequest('amounts have at most 7 decimal places');

    const fields: Record<string, string> = {};
    for (const k of [
      ...Object.keys(BASE_FIELDS),
      ...Object.keys(BANK_FIELDS),
      ...Object.keys(EXTRA_FIELDS),
    ]) {
      const v = p[k];
      if (typeof v === 'string' && v.trim() !== '') fields[k] = v.trim().slice(0, 200);
    }
    if (fields.email_address && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(fields.email_address))
      throw badRequest('email_address does not look like an email address');
    if (fields.birth_date && !/^\d{4}-\d{2}-\d{2}$/.test(fields.birth_date))
      throw badRequest('birth_date must be YYYY-MM-DD');

    // A magic amount typed into the form applies only if it fits this kind of transfer.
    const magic = scenarioForAmount(amount);
    const scenario = magic && magic.appliesTo.includes(tx.kind) ? magic.id : tx.scenario;
    tx.requestedAmount = amount;
    await ctx.processor.save(tx);

    if (getScenario(scenario).transfer === 'abandon_popup') {
      await ctx.processor.interactiveClosed(tx.id, scenario);
      return { ...(await view((await ctx.processor.get(tx.id))!)), closed: true };
    }

    const customer = await customers.upsert({
      session: tx.session,
      account: tx.base,
      ...(customerMemo(tx) ? { memo: customerMemo(tx) } : {}),
      fields,
      scenario,
    });
    const missing = missingFields(customer, tx.kind);
    if (customer.status === 'NEEDS_INFO' && Object.keys(missing).length > 0) {
      const fresh = (await ctx.processor.get(tx.id))!;
      return {
        ...(await view(fresh)),
        missing,
        message: customer.message ?? 'Some details are missing.',
      };
    }
    const done = await ctx.processor.interactiveCompleted(tx.id, {
      amount,
      form: customer.fields,
      customerRejected: customer.status === 'REJECTED',
      scenario,
      ...(quote ? { quote } : {}),
    });
    return view(done);
  });

  /**
   * Backs more_info_url. Anyone holding the (random) transaction id may read its status, as with
   * a real anchor's status page; customer details are never included.
   */
  app.get('/interactive/api/status', async (req) => {
    const p = params(req);
    if (!p.transaction_id) throw badRequest('transaction_id is required');
    const tx = await ctx.processor.get(p.transaction_id);
    if (!tx) throw new HttpError(404, 'transaction not found');
    return {
      transaction: toSep24(tx, ctx.config.publicUrl),
      asset: { code: ctx.sbx.code, issuer: ctx.sbx.issuer, id: ctx.sbx.id },
      mode: ctx.config.mode,
      status_description: STATUS_DESCRIPTIONS[tx.status],
    };
  });

  app.post('/interactive/api/closed', { config: { logged: true } }, async (req, reply) => {
    const tx = await load(req, { allowExpiredUrl: true });
    if (!isFinal(tx.status)) await ctx.processor.interactiveClosed(tx.id);
    return reply.code(204).send();
  });
}
