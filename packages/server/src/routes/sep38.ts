import {
  QuoteError,
  getScenario,
  indicativePrice,
  isDecimalString,
  priceFromBuy,
  priceFromSell,
  type PriceResult,
  type QuoteAsset,
} from '@anchor-sandbox/engine';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Ctx } from '../context.ts';
import { authenticate, badRequest, notFound, params, sessionOf } from '../http.ts';
import type { Quote } from '../processor.ts';

export const DEFAULT_QUOTE_TTL_SECONDS = 300;
export const MAX_QUOTE_TTL_SECONDS = 3600;

const BANK = [{ name: 'bank_transfer', description: 'Bank transfer (simulated; no money moves).' }];

/** Fiat assets the sandbox quotes against SBX. Values are fixed so quotes are reproducible. */
export function quoteAssets(ctx: Ctx): QuoteAsset[] {
  return [
    { id: ctx.sbx.id, decimals: 7, usdValue: '1' },
    { id: 'iso4217:USD', decimals: 2, usdValue: '1' },
    { id: 'iso4217:EUR', decimals: 2, usdValue: '1.08' },
  ];
}

const COUNTRIES: Record<string, string[]> = {
  'iso4217:USD': ['USA'],
  'iso4217:EUR': ['DEU', 'FRA', 'ESP', 'ITA', 'NLD'],
};

export async function sep38Routes(app: FastifyInstance, ctx: Ctx): Promise<void> {
  const assets = quoteAssets(ctx);
  const find = (id: string | undefined, name: string): QuoteAsset => {
    if (!id) throw badRequest(`${name} is required`);
    const a = assets.find((x) => x.id === id);
    if (!a) throw badRequest(`${name} ${id} is not supported; GET /sep38/info lists the assets`);
    return a;
  };
  const isFiat = (a: QuoteAsset) => a.id.startsWith('iso4217:');

  function pair(p: Record<string, string | undefined>) {
    const sell = find(p.sell_asset, 'sell_asset');
    const buy = find(p.buy_asset, 'buy_asset');
    if (isFiat(sell) === isFiat(buy))
      throw badRequest('one side must be SBX and the other a fiat currency');
    checkDelivery(p, sell, buy);
    return { sell, buy };
  }

  function checkDelivery(
    p: Record<string, string | undefined>,
    sell: QuoteAsset,
    buy: QuoteAsset | undefined,
  ) {
    if (p.sell_delivery_method && (!isFiat(sell) || p.sell_delivery_method !== 'bank_transfer'))
      throw badRequest(
        `sell_delivery_method ${p.sell_delivery_method} is not offered for ${sell.id}`,
      );
    if (
      p.buy_delivery_method &&
      (!buy || !isFiat(buy) || p.buy_delivery_method !== 'bank_transfer')
    )
      throw badRequest(`buy_delivery_method ${p.buy_delivery_method} is not offered`);
    const fiat = isFiat(sell) ? sell : buy && isFiat(buy) ? buy : undefined;
    if (p.country_code && fiat && !COUNTRIES[fiat.id]!.includes(p.country_code))
      throw badRequest(`country_code ${p.country_code} is not supported for ${fiat.id}`);
  }

  function checkContext(context: string | undefined) {
    if (!context) throw badRequest('context is required (sep24)');
    if (context === 'sep6' || context === 'sep31')
      throw badRequest(`context ${context} is not supported: this sandbox implements SEP-24 only`);
    if (context !== 'sep24') throw badRequest('context must be sep6, sep24 or sep31');
  }

  function compute(
    p: Record<string, string | undefined>,
    sell: QuoteAsset,
    buy: QuoteAsset,
  ): PriceResult {
    if ((p.sell_amount ? 1 : 0) + (p.buy_amount ? 1 : 0) !== 1)
      throw badRequest('give exactly one of sell_amount or buy_amount');
    const amount = (p.sell_amount ?? p.buy_amount)!;
    if (!isDecimalString(amount)) throw badRequest('amounts must be decimal strings');
    try {
      return p.sell_amount ? priceFromSell(sell, buy, amount) : priceFromBuy(sell, buy, amount);
    } catch (e) {
      if (e instanceof QuoteError) throw badRequest(e.message);
      throw e;
    }
  }

  app.get('/sep38/info', { config: { sep: true } }, async () => ({
    assets: assets.map((a) =>
      isFiat(a)
        ? {
            asset: a.id,
            sell_delivery_methods: BANK,
            buy_delivery_methods: BANK,
            country_codes: COUNTRIES[a.id],
          }
        : { asset: a.id },
    ),
  }));

  app.get('/sep38/prices', { config: { sep: true } }, async (req) => {
    const p = params(req);
    if (p.sell_asset && p.buy_asset) throw badRequest('give sell_asset or buy_asset, not both');
    if (p.sell_asset) {
      const sell = find(p.sell_asset, 'sell_asset');
      if (!p.sell_amount || !isDecimalString(p.sell_amount))
        throw badRequest('sell_amount is required');
      checkDelivery(p, sell, undefined);
      return {
        buy_assets: assets
          .filter((a) => isFiat(a) !== isFiat(sell))
          .map((a) => ({ asset: a.id, price: indicativePrice(sell, a), decimals: a.decimals })),
      };
    }
    if (p.buy_asset) {
      const buy = find(p.buy_asset, 'buy_asset');
      if (!p.buy_amount || !isDecimalString(p.buy_amount))
        throw badRequest('buy_amount is required');
      return {
        sell_assets: assets
          .filter((a) => isFiat(a) !== isFiat(buy))
          .map((a) => ({ asset: a.id, price: indicativePrice(a, buy), decimals: a.decimals })),
      };
    }
    throw badRequest('sell_asset (with sell_amount) or buy_asset (with buy_amount) is required');
  });

  app.get('/sep38/price', { config: { sep: true } }, async (req) => {
    const p = params(req);
    checkContext(p.context);
    const { sell, buy } = pair(p);
    return compute(p, sell, buy);
  });

  app.post('/sep38/quote', { config: { sep: true } }, async (req: FastifyRequest) => {
    const auth = await authenticate(ctx, req);
    const p = params(req);
    const session = sessionOf(req);
    checkContext(p.context);
    const { sell, buy } = pair(p);
    const r = compute(p, sell, buy);
    const scenarioTtl = getScenario(session.config.scenario).quoteTtlSeconds;
    // Scenario lifetimes follow timeScale (never under 5 s); the default lifetime does not.
    const short =
      scenarioTtl === undefined
        ? undefined
        : Math.max(5, Math.round(scenarioTtl * session.config.timeScale));
    const ttl = short ?? DEFAULT_QUOTE_TTL_SECONDS;
    const now = Date.now();
    let expires = now + ttl * 1000;
    if (p.expire_after) {
      const want = Date.parse(p.expire_after);
      if (Number.isNaN(want)) throw badRequest('expire_after must be an ISO 8601 date');
      const cap = short ?? MAX_QUOTE_TTL_SECONDS;
      if (want > now + cap * 1000)
        throw badRequest(`quotes can be held for at most ${cap} seconds`);
      expires = Math.max(expires, want);
    }
    const quote: Quote = {
      id: randomUUID(),
      session: session.id,
      account: auth.account,
      expires_at: new Date(expires).toISOString(),
      price: r.price,
      total_price: r.total_price,
      sell_asset: sell.id,
      sell_amount: r.sell_amount,
      buy_asset: buy.id,
      buy_amount: r.buy_amount,
      fee: r.fee,
      ...(p.sell_delivery_method ? { sell_delivery_method: p.sell_delivery_method } : {}),
      ...(p.buy_delivery_method ? { buy_delivery_method: p.buy_delivery_method } : {}),
      context: 'sep24',
      created_at: new Date(now).toISOString(),
    };
    await ctx.store.put('quotes', quote.id, session.id, quote);
    return toPublic(quote);
  });

  app.get('/sep38/quote/:id', { config: { sep: true } }, async (req) => {
    const auth = await authenticate(ctx, req);
    const q = await ctx.store.get<Quote>('quotes', (req.params as { id: string }).id);
    if (!q || q.account !== auth.account) throw notFound('quote not found');
    return toPublic(q);
  });
}

function toPublic(q: Quote) {
  const { session: _s, account: _a, context: _c, created_at: _t, ...rest } = q;
  return rest;
}
