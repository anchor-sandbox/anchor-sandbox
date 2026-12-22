import { checkFormulas } from '@anchor-sandbox/engine';
import { Keypair } from '@stellar/stellar-sdk';
import { OfflinePaymentSender } from '@anchor-sandbox/test-wallet';
import { afterEach, describe, expect, it } from 'vitest';
import { HOME, injectFetch, json, offlineSandbox, wallet } from './helpers.ts';
import type { Sandbox } from '../src/index.ts';

let sb: Sandbox;
afterEach(async () => sb?.close());

const scenario = (s: string, time_scale = 0.01) =>
  json(sb, 'PUT', '/control/scenario', { scenario: s, time_scale });

describe('SEP-12 customers', () => {
  it('walks NEEDS_INFO to ACCEPTED, then deletes', async () => {
    sb = await offlineSandbox();
    const w = wallet(sb);
    expect(await w.getCustomer()).toMatchObject({
      status: 'NEEDS_INFO',
      fields: { first_name: {}, last_name: {}, email_address: {} },
    });
    const { id } = await w.putCustomer({ first_name: 'Ada' });
    const partial = await w.getCustomer({ id });
    expect(partial.status).toBe('NEEDS_INFO');
    expect(Object.keys(partial.fields!)).toEqual(['last_name', 'email_address']);
    expect(partial.provided_fields).toHaveProperty('first_name');
    expect(
      (await w.putCustomer({ last_name: 'Sandbox', email_address: 'ada@example.com' })).id,
    ).toBe(id);
    expect((await w.getCustomer()).status).toBe('ACCEPTED');
    await w.deleteCustomer();
    expect((await w.getCustomer()).id).toBeUndefined();
  });

  it('asks for more fields in needs_more_info and rejects in customer_rejected', async () => {
    sb = await offlineSandbox();
    await scenario('needs_more_info');
    const w = wallet(sb);
    await w.putCustomer({
      first_name: 'Ada',
      last_name: 'Sandbox',
      email_address: 'ada@example.com',
    });
    const more = await w.getCustomer();
    expect(more.status).toBe('NEEDS_INFO');
    expect(Object.keys(more.fields!)).toEqual(['address', 'birth_date']);
    await w.putCustomer({ address: '1 Test Street', birth_date: '1990-01-01' });
    expect((await w.getCustomer()).status).toBe('ACCEPTED');

    await scenario('customer_rejected');
    const r = wallet(sb);
    await r.putCustomer({
      first_name: 'Bob',
      last_name: 'Sandbox',
      email_address: 'bob@example.com',
    });
    expect(await r.getCustomer()).toMatchObject({
      status: 'REJECTED',
      message: expect.stringMatching(/rejected|did not pass/),
    });
  });

  it('refuses another account, unknown fields and bad values', async () => {
    sb = await offlineSandbox();
    const w = wallet(sb);
    const h = { authorization: `Bearer ${await w.authToken()}` };
    expect(
      (
        await json(
          sb,
          'GET',
          `/sep12/customer?account=${Keypair.random().publicKey()}`,
          undefined,
          h,
        )
      ).status,
    ).toBe(403);
    expect((await json(sb, 'PUT', '/sep12/customer', { favourite_colour: 'red' }, h)).status).toBe(
      400,
    );
    expect((await json(sb, 'PUT', '/sep12/customer', { email_address: 'x' }, h)).status).toBe(400);
    expect((await json(sb, 'GET', '/sep12/customer?id=nope', undefined, h)).status).toBe(404);
    expect((await json(sb, 'GET', '/sep12/customer')).status).toBe(403);
    expect(
      (await json(sb, 'PUT', '/sep12/customer/callback', { url: 'https://example.com/cb' }, h))
        .status,
    ).toBe(404);
    await w.putCustomer({ first_name: 'Ada' });
    expect(
      (await json(sb, 'PUT', '/sep12/customer/callback', { url: 'gopher://x' }, h)).status,
    ).toBe(400);
    expect(
      (await json(sb, 'PUT', '/sep12/customer/callback', { url: 'https://example.com/cb' }, h))
        .status,
    ).toBe(200);
    expect(
      (await json(sb, 'DELETE', `/sep12/customer/${Keypair.random().publicKey()}`, undefined, h))
        .status,
    ).toBe(403);
  });

  it('accepts binary SEP-9 fields in multipart and keeps only their names', async () => {
    sb = await offlineSandbox();
    const w = wallet(sb);
    const token = await w.authToken();
    const boundary = 'xxBOUNDARYxx';
    const body =
      `--${boundary}\r\nContent-Disposition: form-data; name="first_name"\r\n\r\nAda\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="photo_id_front"; filename="id.png"\r\nContent-Type: image/png\r\n\r\nPNGDATA\r\n--${boundary}--\r\n`;
    const res = await sb.app.inject({
      method: 'PUT',
      url: '/sep12/customer',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: body,
    });
    expect(res.statusCode).toBe(202);
    const c = await sb.ctx.store.get<{ files: string[]; fields: Record<string, string> }>(
      'customers',
      JSON.parse(res.body).id,
    );
    expect(c).toMatchObject({ files: ['photo_id_front'], fields: { first_name: 'Ada' } });
  });
});

describe('SEP-38 quotes', () => {
  it('lists assets and indicative prices', async () => {
    sb = await offlineSandbox();
    const info = await json(sb, 'GET', '/sep38/info');
    expect(info.body.assets.map((a: { asset: string }) => a.asset)).toEqual([
      sb.ctx.sbx.id,
      'iso4217:USD',
      'iso4217:EUR',
    ]);
    expect(info.body.assets[1].sell_delivery_methods[0].name).toBe('bank_transfer');
    const prices = await json(sb, 'GET', '/sep38/prices?sell_asset=iso4217:EUR&sell_amount=10');
    expect(prices.body.buy_assets).toEqual([
      { asset: sb.ctx.sbx.id, price: '0.925925925926', decimals: 7 },
    ]);
    const sellPrices = await json(
      sb,
      'GET',
      `/sep38/prices?buy_asset=${encodeURIComponent(sb.ctx.sbx.id)}&buy_amount=10`,
    );
    expect(sellPrices.body.sell_assets.map((a: { asset: string }) => a.asset)).toEqual([
      'iso4217:USD',
      'iso4217:EUR',
    ]);
  });

  it('prices both ways with exact fee arithmetic', async () => {
    sb = await offlineSandbox();
    const w = wallet(sb);
    const p = await w.price({
      sell_asset: 'iso4217:USD',
      buy_asset: sb.ctx.sbx.id,
      sell_amount: '100',
    });
    expect(p).toMatchObject({
      sell_amount: '100.00',
      buy_amount: '98.9000000',
      fee: { total: '1.10', asset: 'iso4217:USD' },
      total_price: '1.011122345804',
    });
    const b = await w.price({
      sell_asset: 'iso4217:EUR',
      buy_asset: sb.ctx.sbx.id,
      buy_amount: '50',
    });
    expect(b).toMatchObject({ sell_amount: '46.87', fee: { total: '0.57' } });
    expect(checkFormulas(b as never, 2)).toEqual({ totalOk: true, priceOk: true });
  });

  it('validates price requests', async () => {
    sb = await offlineSandbox();
    const id = encodeURIComponent(sb.ctx.sbx.id);
    const bad = async (q: string) => (await json(sb, 'GET', `/sep38/price?${q}`)).status;
    expect(await bad(`sell_asset=iso4217:USD&buy_asset=${id}&sell_amount=1`)).toBe(400); // no context
    expect(await bad(`context=sep31&sell_asset=iso4217:USD&buy_asset=${id}&sell_amount=1`)).toBe(
      400,
    );
    expect(
      await bad('context=sep24&sell_asset=iso4217:USD&buy_asset=iso4217:EUR&sell_amount=1'),
    ).toBe(400);
    expect(
      await bad(`context=sep24&sell_asset=iso4217:USD&buy_asset=${id}&sell_amount=1&buy_amount=1`),
    ).toBe(400);
    expect(await bad(`context=sep24&sell_asset=iso4217:USD&buy_asset=${id}&sell_amount=0.10`)).toBe(
      400,
    );
    expect(await bad(`context=sep24&sell_asset=iso4217:JPY&buy_asset=${id}&sell_amount=1`)).toBe(
      400,
    );
    expect(
      await bad(
        `context=sep24&sell_asset=iso4217:USD&buy_asset=${id}&sell_amount=1&country_code=FRA`,
      ),
    ).toBe(400);
    expect(
      await bad(`context=sep24&sell_asset=iso4217:USD&buy_asset=${id}&sell_amount=1.001`),
    ).toBe(400);
  });

  it('firm quotes belong to their account and drive a quoted deposit', async () => {
    sb = await offlineSandbox();
    await scenario('successful_deposit');
    const w = wallet(sb);
    const q = await w.quote({
      sell_asset: 'iso4217:EUR',
      buy_asset: sb.ctx.sbx.id,
      sell_amount: '50',
      sell_delivery_method: 'bank_transfer',
    });
    expect(Date.parse(q.expires_at) - Date.now()).toBeGreaterThan(290_000);
    const other = wallet(sb);
    const h = { authorization: `Bearer ${await other.authToken()}` };
    expect((await json(sb, 'GET', `/sep38/quote/${q.id}`, undefined, h)).status).toBe(404);
    expect(
      (
        await json(
          sb,
          'POST',
          '/sep24/transactions/deposit/interactive',
          { asset_code: 'SBX', quote_id: q.id },
          h,
        )
      ).status,
    ).toBe(400);
    const r = await w.deposit({ amount: q.sell_amount, quoteId: q.id, timeoutMs: 20_000 });
    expect(r.transaction).toMatchObject({
      status: 'completed',
      quote_id: q.id,
      amount_in: q.sell_amount,
      amount_in_asset: 'iso4217:EUR',
      amount_out: q.buy_amount,
      amount_fee: q.fee.total,
    });
  }, 30_000);

  it('quote_expires: 20 second quotes; a late withdrawal payment is refunded', async () => {
    sb = await offlineSandbox();
    await scenario('quote_expires', 1);
    const w = wallet(sb);
    const q = await w.quote({
      sell_asset: sb.ctx.sbx.id,
      buy_asset: 'iso4217:USD',
      sell_amount: '30',
    });
    const ttl = Date.parse(q.expires_at) - Date.now();
    expect(ttl).toBeGreaterThan(18_000);
    expect(ttl).toBeLessThanOrEqual(20_000);
    const h = { authorization: `Bearer ${await w.authToken()}` };
    const late = new Date(Date.now() + 60_000).toISOString();
    expect(
      (
        await json(
          sb,
          'POST',
          '/sep38/quote',
          {
            context: 'sep24',
            sell_asset: sb.ctx.sbx.id,
            buy_asset: 'iso4217:USD',
            sell_amount: '30',
            expire_after: late,
          },
          h,
        )
      ).status,
    ).toBe(400);

    // Expire the quote, then pay: the processor refunds instead of using a stale price.
    const s = await w.start('withdraw', { amount: q.sell_amount, quoteId: q.id });
    await w.completeInteractive(s.url, { amount: q.sell_amount });
    const stored = await sb.ctx.store.get<Record<string, string>>('quotes', q.id);
    await sb.ctx.store.put('quotes', q.id, stored!.session!, {
      ...stored,
      expires_at: new Date(Date.now() - 1000).toISOString(),
    });
    const tx = await w.getTransaction(s.id);
    const payer = new OfflinePaymentSender({
      baseUrl: `http://${HOME}`,
      from: w.account,
      fetch: injectFetch(sb.app),
    });
    await payer.pay({
      to: tx.withdraw_anchor_account!,
      amount: q.sell_amount,
      memo: tx.withdraw_memo!,
      memoType: 'id',
    });
    const done = await w.waitFor(
      s.id,
      (t) => t.status === 'refunded',
      () => {},
      10_000,
    );
    expect(done).toMatchObject({ status: 'refunded', refunds: { amount_refunded: '30.0000000' } });
    expect(done.message).toMatch(/quote expired/);
  }, 30_000);
});

describe('more_info_url', () => {
  it('serves a status page API by transaction id without customer details', async () => {
    const { offlineSandbox: start, wallet: mk } = await import('./helpers.ts');
    const sb = await start();
    try {
      const w = mk(sb);
      const s = await w.start('deposit', { amount: '10' });
      const tx = await w.getTransaction(s.id);
      const url = new URL(tx.more_info_url!);
      expect(url.pathname).toBe('/interactive/status');
      const r = await sb.app.inject({ url: `/interactive/api/status${url.search}` });
      expect(r.statusCode).toBe(200);
      expect(r.json()).toMatchObject({
        transaction: { id: s.id, status: 'incomplete' },
        mode: 'offline',
      });
      expect(r.json().status_description).toMatch(/\w/);
      expect(JSON.stringify(r.json())).not.toMatch(/first_name|email/);
      expect(
        (await sb.app.inject({ url: '/interactive/api/status?transaction_id=nope' })).statusCode,
      ).toBe(404);
      expect((await sb.app.inject({ url: '/interactive/api/status' })).statusCode).toBe(400);
    } finally {
      await sb.close();
    }
  });
});
