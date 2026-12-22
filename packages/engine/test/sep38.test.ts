import { describe, expect, it } from 'vitest';
import { add, dec, format, mul, sub, cmp } from '../src/decimal.ts';
import {
  QuoteError,
  checkFormulas,
  indicativePrice,
  priceFromBuy,
  priceFromSell,
  type QuoteAsset,
} from '../src/sep38.ts';

const USD: QuoteAsset = { id: 'iso4217:USD', decimals: 2, usdValue: '1' };
const EUR: QuoteAsset = { id: 'iso4217:EUR', decimals: 2, usdValue: '1.08' };
const SBX: QuoteAsset = { id: 'stellar:SBX:GISSUER', decimals: 7, usdValue: '1' };

describe('SEP-38 arithmetic', () => {
  it('sell 100 USD for SBX: 1% + 0.10 fee in USD', () => {
    const r = priceFromSell(USD, SBX, '100');
    expect(r.fee.total).toBe('1.10');
    expect(r.fee.asset).toBe('iso4217:USD');
    expect(r.sell_amount).toBe('100.00');
    expect(r.buy_amount).toBe('98.9000000');
    expect(r.price).toBe('1');
    expect(r.total_price).toBe('1.011122345804');
    expect(r.fee.details.map((d) => d.amount)).toEqual(['0.10', '1.00']);
    const sum = r.fee.details.reduce((acc, d) => add(acc, dec(d.amount)), dec('0'));
    expect(format(sum, 2)).toBe(r.fee.total);
  });

  it('buy exactly 50 SBX with EUR', () => {
    const r = priceFromBuy(EUR, SBX, '50');
    // 50 SBX = 50 USD = 46.2962... EUR -> 46.30 net, gross (46.30 + 0.10) / 0.99 = 46.8687 -> 46.87
    expect(r.buy_amount).toBe('50.0000000');
    expect(r.sell_amount).toBe('46.87');
    expect(r.fee.total).toBe('0.57');
    expect(checkFormulas(r, 2)).toEqual({ totalOk: true, priceOk: true });
  });

  it('sell SBX for EUR rounds the buy side down', () => {
    const r = priceFromSell(SBX, EUR, '10');
    // fee = 0.10 + 0.1 = 0.2 SBX; 9.8 USD = 9.0740740.. EUR -> 9.07
    expect(r.fee.total).toBe('0.2000000');
    expect(r.buy_amount).toBe('9.07');
  });

  it('holds both price formulas across many amounts and pairs', () => {
    const pairs: Array<[QuoteAsset, QuoteAsset]> = [
      [USD, SBX],
      [EUR, SBX],
      [SBX, USD],
      [SBX, EUR],
    ];
    const amounts = [
      '1',
      '1.37',
      '9.99',
      '10',
      '33.33',
      '100',
      '250.5',
      '999.99',
      '1234.56',
      '9999',
    ];
    for (const [sell, buy] of pairs) {
      for (const a of amounts) {
        const s = priceFromSell(sell, buy, a);
        expect(checkFormulas(s, sell.decimals), `sell ${a} ${sell.id}->${buy.id}`).toEqual({
          totalOk: true,
          priceOk: true,
        });
        const b = priceFromBuy(sell, buy, a);
        expect(checkFormulas(b, sell.decimals), `buy ${a} ${sell.id}->${buy.id}`).toEqual({
          totalOk: true,
          priceOk: true,
        });
        // The anchor is never short: what the buyer pays covers the net amount plus the fee.
        expect(
          cmp(dec(b.sell_amount), add(mul(dec(b.price), dec(b.buy_amount)), dec('0'))) >= 0,
        ).toBe(true);
        expect(cmp(sub(dec(b.sell_amount), dec(b.fee.total)), dec('0')) > 0).toBe(true);
      }
    }
  });

  it('refuses amounts that cannot cover the fee or have too many decimals', () => {
    expect(() => priceFromSell(USD, SBX, '0.10')).toThrow(QuoteError);
    expect(() => priceFromSell(USD, SBX, '0')).toThrow(QuoteError);
    expect(() => priceFromSell(USD, SBX, '1.001')).toThrow(/decimals/);
    expect(() => priceFromBuy(EUR, SBX, '1.00000001')).toThrow(/decimals/);
  });

  it('indicative prices', () => {
    expect(indicativePrice(USD, SBX)).toBe('1');
    expect(indicativePrice(SBX, EUR)).toBe('1.08');
    expect(indicativePrice(EUR, USD)).toBe('0.925925925926');
  });
});
