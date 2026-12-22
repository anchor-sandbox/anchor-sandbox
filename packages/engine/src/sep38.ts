import { add, cmp, dec, div, format, mul, rescale, sub, type Dec } from './decimal.ts';

/**
 * SEP-38 price and quote arithmetic. Followed: SEP-38 v2.5.1, "Price Formulas".
 *
 * The sandbox charges its fee in the sell asset, so these hold for every price and quote:
 *   sell_amount = total_price * buy_amount
 *   sell_amount - fee = price * buy_amount
 * Both are exact up to the rounding of the published decimal strings.
 */
export interface QuoteAsset {
  /** Asset Identification Format, e.g. "iso4217:USD" or "stellar:SBX:G...". */
  id: string;
  decimals: number;
  /** Value of one unit in USD, as a decimal string. Exact. */
  usdValue: string;
}

export interface FeeSchedule {
  /** Fixed fee in units of the sell asset. */
  fixed: string;
  /** Proportional fee, e.g. "0.01" for 1%. */
  rate: string;
}

export const DEFAULT_FEE: FeeSchedule = { fixed: '0.10', rate: '0.01' };

/** Decimal places used for published price strings. */
export const PRICE_DECIMALS = 12;

export interface PriceResult {
  price: string;
  total_price: string;
  sell_amount: string;
  buy_amount: string;
  fee: {
    total: string;
    asset: string;
    details: Array<{ name: string; description?: string; amount: string }>;
  };
}

export class QuoteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QuoteError';
  }
}

/** Exchange rate as a fraction: how many buy units one sell unit is worth = usd(sell)/usd(buy). */
function rate(sell: QuoteAsset, buy: QuoteAsset): { num: Dec; den: Dec } {
  return { num: dec(sell.usdValue), den: dec(buy.usdValue) };
}

function feeFor(sellAmount: Dec, sell: QuoteAsset, schedule: FeeSchedule): Dec {
  const raw = add(dec(schedule.fixed), mul(dec(schedule.rate), sellAmount));
  return rescale(raw, sell.decimals, 'up');
}

function breakdown(fixed: Dec, total: Dec, sell: QuoteAsset, schedule: FeeSchedule) {
  const service = sub(total, fixed);
  return [
    {
      name: 'Network fee',
      description: 'Fixed fee per conversion (sandbox).',
      amount: format(fixed, sell.decimals),
    },
    {
      name: 'Service fee',
      description: `${format(mul(dec(schedule.rate), dec(100)))}% of the sell amount (sandbox).`,
      amount: format(service, sell.decimals),
    },
  ];
}

function result(
  sell: QuoteAsset,
  buy: QuoteAsset,
  S: Dec,
  B: Dec,
  F: Dec,
  schedule: FeeSchedule,
): PriceResult {
  if (cmp(B, dec('0')) <= 0) throw new QuoteError('amount is too small to cover the fee');
  const fixed = rescale(dec(schedule.fixed), sell.decimals, 'up');
  return {
    price: format(div(sub(S, F), B, PRICE_DECIMALS, 'half-up')),
    total_price: format(div(S, B, PRICE_DECIMALS, 'half-up')),
    sell_amount: format(S, sell.decimals),
    buy_amount: format(B, buy.decimals),
    fee: {
      total: format(F, sell.decimals),
      asset: sell.id,
      details: breakdown(fixed, F, sell, schedule),
    },
  };
}

/** Price when the client fixes how much it sells. */
export function priceFromSell(
  sell: QuoteAsset,
  buy: QuoteAsset,
  sellAmount: string,
  schedule: FeeSchedule = DEFAULT_FEE,
): PriceResult {
  const S = dec(sellAmount);
  if (cmp(S, dec('0')) <= 0) throw new QuoteError('sell_amount must be positive');
  if (S.scale > sell.decimals)
    throw new QuoteError(`sell_amount has more than ${sell.decimals} decimals`);
  const F = feeFor(S, sell, schedule);
  const { num, den } = rate(sell, buy);
  // B = (S - F) * usd(sell) / usd(buy), rounded down so the anchor never over-delivers.
  const B = div(mul(sub(S, F), num), den, buy.decimals, 'down');
  return result(sell, buy, S, B, F, schedule);
}

/** Price when the client fixes how much it buys. */
export function priceFromBuy(
  sell: QuoteAsset,
  buy: QuoteAsset,
  buyAmount: string,
  schedule: FeeSchedule = DEFAULT_FEE,
): PriceResult {
  const B = dec(buyAmount);
  if (cmp(B, dec('0')) <= 0) throw new QuoteError('buy_amount must be positive');
  if (B.scale > buy.decimals)
    throw new QuoteError(`buy_amount has more than ${buy.decimals} decimals`);
  const { num, den } = rate(sell, buy);
  // Sell units needed before fees: N = B * usd(buy) / usd(sell), rounded up so the anchor is never short.
  const N = div(mul(B, den), num, sell.decimals, 'up');
  // Gross sell amount covering the fee: S = (N + fixed) / (1 - rate), rounded up.
  const S = div(
    add(N, dec(schedule.fixed)),
    sub(dec('1'), dec(schedule.rate)),
    sell.decimals,
    'up',
  );
  const F = sub(S, N);
  return result(sell, buy, S, B, F, schedule);
}

/** Indicative price of one unit of `asset` in terms of `sellAsset`, for GET /prices. */
export function indicativePrice(sellAsset: QuoteAsset, asset: QuoteAsset): string {
  // price = how many sell units one `asset` unit costs = usd(asset)/usd(sell)
  return format(div(dec(asset.usdValue), dec(sellAsset.usdValue), PRICE_DECIMALS, 'half-up'));
}

/** Check a published price against both SEP-38 formulas. Used by tests and the inspector. */
export function checkFormulas(
  r: PriceResult,
  sellDecimals: number,
): { totalOk: boolean; priceOk: boolean } {
  const S = dec(r.sell_amount);
  const B = dec(r.buy_amount);
  const F = dec(r.fee.total);
  const unit = { units: 1n, scale: sellDecimals };
  const close = (a: Dec, b: Dec) => {
    const d = sub(a, b);
    const abs = d.units < 0n ? { units: -d.units, scale: d.scale } : d;
    return cmp(abs, unit) < 0;
  };
  return {
    totalOk: close(mul(dec(r.total_price), B), S),
    priceOk: close(mul(dec(r.price), B), sub(S, F)),
  };
}
