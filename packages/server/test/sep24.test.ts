import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SCENARIOS, type Kind, type ScenarioId } from '@anchor-sandbox/engine';
import { Keypair } from '@stellar/stellar-sdk';
import { OfflinePaymentSender, type TestWallet } from '@anchor-sandbox/test-wallet';
import { afterEach, describe, expect, it } from 'vitest';
import { HOME, injectFetch, json, offlineSandbox, wallet } from './helpers.ts';
import type { Sandbox } from '../src/index.ts';

let sb: Sandbox;
afterEach(async () => sb?.close());

async function setScenario(scenario: ScenarioId, timeScale = 0.01) {
  const r = await json(sb, 'PUT', '/control/scenario', { scenario, time_scale: timeScale });
  expect(r.status).toBe(200);
}

function payer(w: TestWallet) {
  return new OfflinePaymentSender({
    baseUrl: `http://${HOME}`,
    from: w.account,
    fetch: injectFetch(sb.app),
  });
}

async function detail(id: string) {
  return (await json(sb, 'GET', `/control/transactions/${id}`)).body;
}

async function waitUntil<T>(fn: () => Promise<T | undefined>, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v !== undefined) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 25));
  }
}

async function observations() {
  return (await json(sb, 'GET', '/control/events?kinds=obs&limit=2000')).body.events.map(
    (e: { data: unknown }) => e.data,
  ) as Array<Record<string, any>>;
}

describe('SEP-24 /info', () => {
  it('describes SBX deposits and withdrawals with limits and fees', async () => {
    sb = await offlineSandbox();
    const r = await json(sb, 'GET', '/sep24/info');
    expect(r.status).toBe(200);
    expect(r.body.deposit.SBX).toEqual({
      enabled: true,
      min_amount: 1,
      max_amount: 10000,
      fee_fixed: 0.1,
      fee_percent: 1,
    });
    expect(r.body.withdraw.SBX.enabled).toBe(true);
    expect(r.body.features).toEqual({ account_creation: false, claimable_balances: false });
    expect(r.headers['access-control-allow-origin']).toBe('*');
  });
});

describe('SEP-24 deposit and withdrawal (offline)', () => {
  it('completes a deposit with exact fees and a simulated payment', async () => {
    sb = await offlineSandbox();
    await setScenario('successful_deposit');
    const w = wallet(sb);
    const r = await w.deposit({ amount: '100' });
    expect(r.transaction.status).toBe('completed');
    expect(r.transaction.amount_in).toBe('100.00');
    expect(r.transaction.amount_fee).toBe('1.10');
    expect(r.transaction.amount_out).toBe('98.90');
    expect(r.transaction.stellar_transaction_id).toMatch(/^simulated-/);
    expect(r.transaction.sandbox_simulated).toBe(true);
    expect(r.transaction.to).toBe(w.account);
    expect(r.transaction.external_transaction_id).toMatch(/^SBXBANK-/);
    const d = await detail(r.transaction.id);
    expect(d.sandbox.timeline.map((t: { to: string }) => t.to)).toEqual([
      'incomplete',
      'pending_user_transfer_start',
      'pending_anchor',
      'pending_stellar',
      'completed',
    ]);
  });

  it('completes a withdrawal paid with the id memo the anchor gave', async () => {
    sb = await offlineSandbox();
    await setScenario('successful_withdrawal');
    const w = wallet(sb);
    const r = await w.withdraw({ amount: '100', payer: payer(w) });
    expect(r.transaction.status).toBe('completed');
    expect(r.transaction.amount_in).toBe('100.0000000');
    expect(r.transaction.amount_fee).toBe('1.1000000');
    expect(r.transaction.amount_out).toBe('98.90');
    expect(r.transaction.withdraw_anchor_account).toBe(sb.ctx.keys.distribution.publicKey());
    expect(r.transaction.withdraw_memo_type).toBe('id');
    expect(r.paymentHashes).toHaveLength(1);
    expect(r.transaction.stellar_transaction_id).toBe(r.paymentHashes[0]);
    const pays = (await observations()).filter((o) => o.type === 'payment');
    expect(pays).toHaveLength(1);
    expect(pays[0]).toMatchObject({
      matched: true,
      statusAtReceipt: 'pending_user_transfer_start',
      amount: '100.0000000',
      simulated: true,
    });
  });

  const cases: Array<[ScenarioId, Kind]> = [];
  for (const s of SCENARIOS) {
    for (const kind of ['deposit', 'withdrawal'] as const)
      if (s.statusPath?.[kind]) cases.push([s.id, kind]);
  }
  it.each(cases)(
    'scenario %s follows its documented %s status path',
    async (scenario, kind) => {
      sb = await offlineSandbox();
      await setScenario(scenario);
      const w = wallet(sb);
      const s = SCENARIOS.find((x) => x.id === scenario)!;
      const amount = s.magicAmount && s.category !== 'customer' ? '25' : '25';
      const r =
        kind === 'deposit'
          ? await w.deposit({ amount, timeoutMs: 20_000 })
          : await w.withdraw({
              amount,
              payer: payer(w),
              timeoutMs: 20_000,
              ...(scenario === 'popup_closed' ? { closePopup: true } : {}),
            });
      const expected = s.statusPath![kind]!;
      expect(r.transaction.status).toBe(expected.at(-1));
      const d = await detail(r.transaction.id);
      expect(d.sandbox.timeline.map((t: { to: string }) => t.to)).toEqual(expected);
      if (['error', 'too_small', 'too_large', 'refunded', 'expired'].includes(r.transaction.status))
        expect(r.transaction.message).toBeTruthy();
    },
    30_000,
  );

  it.each([
    ['10.06', 'on_hold'],
    ['10.04', 'stuck_pending'],
    ['10.08', 'partial_refund'],
    ['10.02', 'needs_more_info'],
  ])(
    'magic amount %s triggers %s for deposits',
    async (amount, scenario) => {
      sb = await offlineSandbox();
      await setScenario('successful_deposit');
      const w = wallet(sb);
      const r = await w.deposit({ amount, timeoutMs: 20_000 });
      expect(r.transaction.status).toBe('completed');
      const d = await detail(r.transaction.id);
      expect(d.sandbox.scenario).toBe(scenario);
      const path = d.sandbox.timeline.map((t: { to: string }) => t.to);
      if (scenario === 'on_hold')
        expect(path).toEqual([
          'incomplete',
          'pending_user_transfer_start',
          'pending_anchor',
          'on_hold',
          'pending_anchor',
          'pending_stellar',
          'completed',
        ]);
      if (scenario === 'partial_refund') {
        expect(r.transaction.refunds).toMatchObject({ amount_refunded: '2.52' });
        expect(r.transaction.amount_out).toBe('7.35'); // 10.08 - 0.21 fee - 2.52 refunded
      }
    },
    30_000,
  );

  it('runs pending_trust for missing trustlines, then completes', async () => {
    sb = await offlineSandbox();
    await setScenario('account_missing');
    const w = wallet(sb);
    const r = await w.deposit({ amount: '25', timeoutMs: 20_000 });
    expect(r.transaction.status).toBe('completed');
    const d = await detail(r.transaction.id);
    expect(d.sandbox.timeline.map((t: { to: string }) => t.to)).toContain('pending_trust');
  }, 30_000);

  it('refunds a withdrawal on chain for full_refund and partial_refund', async () => {
    sb = await offlineSandbox();
    await setScenario('partial_refund');
    const w = wallet(sb);
    const r = await w.withdraw({ amount: '40', payer: payer(w), timeoutMs: 20_000 });
    expect(r.transaction.status).toBe('completed');
    expect(r.transaction.refunds).toMatchObject({
      amount_refunded: '10.0000000',
      payments: [{ id_type: 'stellar', amount: '10.0000000' }],
    });
    // 30 SBX left, fee 0.10 + 0.30
    expect(r.transaction.amount_out).toBe('29.60');
  }, 30_000);
});

describe('SEP-24 payments that do not match', () => {
  it('bounces a payment with the wrong memo and the withdrawal expires', async () => {
    sb = await offlineSandbox();
    await setScenario('wrong_memo');
    const w = wallet(sb, { mistakes: ['wrong_memo'] });
    const r = await w.withdraw({ amount: '25', payer: payer(w), timeoutMs: 20_000 });
    expect(r.transaction.status).toBe('expired');
    const pays = (await observations()).filter((o) => o.type === 'payment');
    expect(pays).toHaveLength(1);
    expect(pays[0]).toMatchObject({ matched: false, candidateTxIds: [r.transaction.id] });
    const events = (await json(sb, 'GET', '/control/events?kinds=payment_returned')).body.events;
    expect(events).toHaveLength(1);
  }, 30_000);

  it('uses the first payment and returns a second one', async () => {
    sb = await offlineSandbox();
    await setScenario('double_payment');
    const w = wallet(sb, { mistakes: ['pay_twice'] });
    const r = await w.withdraw({ amount: '25', payer: payer(w), timeoutMs: 20_000 });
    expect(r.transaction.status).toBe('completed');
    const pays = (await observations()).filter((o) => o.type === 'payment');
    expect(pays.map((p) => Boolean(p.duplicate))).toEqual([false, true]);
    expect(
      (await json(sb, 'GET', '/control/events?kinds=payment_returned')).body.events,
    ).toHaveLength(1);
  }, 30_000);

  it('returns a payment sent before the form was finished', async () => {
    sb = await offlineSandbox();
    await setScenario('successful_withdrawal', 0.01);
    const w = wallet(sb, { mistakes: ['pay_early'] });
    const r = await w.withdraw({ amount: '25', payer: payer(w), timeoutMs: 20_000 });
    // The early payment is returned; the second one, made when asked, completes the withdrawal.
    expect(r.transaction.status).toBe('completed');
    expect(r.transaction.stellar_transaction_id).toBeTruthy();
    const obs = await observations();
    const pays = obs.filter((o) => o.type === 'payment');
    expect(pays).toHaveLength(2);
    expect(pays[0]).toMatchObject({ matched: true, statusAtReceipt: 'incomplete' });
    expect(pays[1]).toMatchObject({
      matched: true,
      statusAtReceipt: 'pending_user_transfer_start',
    });
    expect(pays[1]).not.toHaveProperty('duplicate');
    const events = (await json(sb, 'GET', '/control/events')).body.events as Array<{
      kind: string;
      data: unknown;
    }>;
    expect(
      events.some(
        (e) =>
          e.kind === 'payment_returned' &&
          JSON.stringify(e.data).includes('before the anchor asked'),
      ),
    ).toBe(true);
  }, 30_000);

  it('uses the amount that arrived when it differs from amount_in', async () => {
    sb = await offlineSandbox();
    await setScenario('successful_withdrawal');
    const w = wallet(sb, { mistakes: ['wrong_amount'] });
    const r = await w.withdraw({ amount: '25', payer: payer(w), timeoutMs: 20_000 });
    expect(r.transaction.status).toBe('completed');
    expect(r.transaction.amount_in).toBe('26.0000000');
    const pays = (await observations()).filter((o) => o.type === 'payment');
    expect(pays[0]).toMatchObject({ amount: '26.0000000', expected: { amount: '25.0000000' } });
  }, 30_000);
});

describe('SEP-24 requests', () => {
  it('requires a token and validates parameters', async () => {
    sb = await offlineSandbox();
    expect(
      (await json(sb, 'POST', '/sep24/transactions/deposit/interactive', { asset_code: 'SBX' }))
        .body,
    ).toEqual({
      type: 'authentication_required',
      error: 'Log in with SEP-10 or SEP-45 and send the token as Authorization: Bearer <token>.',
    });
    const w = wallet(sb);
    const token = await w.authToken();
    const h = { authorization: `Bearer ${token}` };
    const post = (body: Record<string, unknown>, kind = 'deposit') =>
      json(sb, 'POST', `/sep24/transactions/${kind}/interactive`, body, h);
    expect((await post({})).status).toBe(400);
    expect((await post({ asset_code: 'USDC' })).body.error).toMatch(/not supported/);
    expect(
      (await post({ asset_code: 'SBX', asset_issuer: Keypair.random().publicKey() })).status,
    ).toBe(400);
    expect((await post({ asset_code: 'SBX', amount: '-1' })).status).toBe(400);
    expect((await post({ asset_code: 'SBX', memo: 'abc', memo_type: 'id' })).status).toBe(400);
    expect((await post({ asset_code: 'SBX', memo: 'x'.repeat(29) })).status).toBe(400);
    expect((await post({ asset_code: 'SBX', account: 'GNOTANACCOUNT' })).status).toBe(400);
    expect(
      (await post({ asset_code: 'SBX', account: Keypair.random().publicKey() }, 'withdraw')).body
        .error,
    ).toMatch(/authenticated account/);
    expect((await post({ asset_code: 'SBX', on_change_callback: 'ftp://x' })).status).toBe(400);
    const ok = await post({ asset_code: 'SBX', amount: '12', memo: 'hello' });
    expect(ok.status).toBe(200);
    expect(ok.body.type).toBe('interactive_customer_info_needed');
    expect(ok.body.url).toMatch(
      new RegExp(`^http://${HOME}/interactive/deposit\\?transaction_id=${ok.body.id}&token=`),
    );
    const tx = await w.getTransaction(ok.body.id);
    expect(tx).toMatchObject({
      status: 'incomplete',
      kind: 'deposit',
      deposit_memo: 'hello',
      deposit_memo_type: 'text',
      amount_in: null,
    });
    expect(tx.more_info_url).toBe(`http://${HOME}/interactive/status?transaction_id=${ok.body.id}`);
  });

  it('only shows a wallet its own transactions, with filters and paging', async () => {
    sb = await offlineSandbox();
    const a = wallet(sb);
    const b = wallet(sb);
    const d1 = await a.start('deposit', { amount: '5' });
    await new Promise((r) => setTimeout(r, 5));
    const w1 = await a.start('withdraw', { amount: '5' });
    await new Promise((r) => setTimeout(r, 5));
    const d2 = await a.start('deposit', { amount: '5' });
    await b.start('deposit', { amount: '5' });
    await expect(b.getTransaction(d1.id)).rejects.toMatchObject({ status: 404 });
    expect((await a.listTransactions()).map((t) => t.id)).toEqual([d2.id, w1.id, d1.id]);
    expect((await a.listTransactions({ kind: 'deposit' })).map((t) => t.id)).toEqual([
      d2.id,
      d1.id,
    ]);
    expect((await a.listTransactions({ limit: '1' })).map((t) => t.id)).toEqual([d2.id]);
    expect((await a.listTransactions({ paging_id: d2.id })).map((t) => t.id)).toEqual([
      w1.id,
      d1.id,
    ]);
    expect(
      await a.listTransactions({ no_older_than: new Date(Date.now() + 60_000).toISOString() }),
    ).toEqual([]);
    await expect(a.listTransactions({ kind: 'swap' })).rejects.toMatchObject({ status: 400 });
    const token = await a.authToken();
    expect(
      (await json(sb, 'GET', '/sep24/transaction', undefined, { authorization: `Bearer ${token}` }))
        .status,
    ).toBe(400);
  });

  it('finds a transaction by stellar_transaction_id and external_transaction_id', async () => {
    sb = await offlineSandbox();
    await setScenario('successful_deposit');
    const w = wallet(sb);
    const r = await w.deposit({ amount: '20' });
    const h = { authorization: `Bearer ${await w.authToken()}` };
    const byStellar = await json(
      sb,
      'GET',
      `/sep24/transaction?stellar_transaction_id=${r.transaction.stellar_transaction_id}`,
      undefined,
      h,
    );
    expect(byStellar.body.transaction.id).toBe(r.transaction.id);
    const byExternal = await json(
      sb,
      'GET',
      `/sep24/transaction?external_transaction_id=${r.transaction.external_transaction_id}`,
      undefined,
      h,
    );
    expect(byExternal.body.transaction.id).toBe(r.transaction.id);
    expect((await json(sb, 'GET', '/sep24/transaction?id=nope', undefined, h)).status).toBe(404);
  });

  it('rejects interactive API calls without the right token', async () => {
    sb = await offlineSandbox();
    const w = wallet(sb);
    const s = await w.start('deposit', { amount: '5' });
    expect(
      (await json(sb, 'GET', `/interactive/api/transaction?transaction_id=${s.id}&token=wrong`))
        .status,
    ).toBe(403);
    expect(
      (
        await json(sb, 'POST', '/interactive/api/submit', {
          transaction_id: s.id,
          token: 'wrong',
          amount: '5',
        })
      ).status,
    ).toBe(403);
    const u = new URL(s.url);
    const view = await json(sb, 'GET', `/interactive/api/transaction?${u.searchParams}`);
    expect(view.status).toBe(200);
    expect(view.body).toMatchObject({
      kind: 'deposit',
      step: 'details',
      prefilled: false,
      amount: '5',
    });
    const bad = await json(sb, 'POST', '/interactive/api/submit', {
      transaction_id: s.id,
      token: u.searchParams.get('token'),
      amount: '5',
      email_address: 'nope',
    });
    expect(bad.status).toBe(400);
  });
});

describe('inspector controls', () => {
  it('moves a transaction along valid transitions only', async () => {
    sb = await offlineSandbox();
    const w = wallet(sb);
    const s = await w.start('deposit', { amount: '5' });
    const bad = await json(sb, 'POST', `/control/transactions/${s.id}/advance`, {
      status: 'completed',
    });
    expect(bad.status).toBe(409);
    expect(bad.body.allowed_next_statuses).toContain('pending_user_transfer_start');
    const ok = await json(sb, 'POST', `/control/transactions/${s.id}/advance`, {
      status: 'pending_user_transfer_start',
      message: 'go',
    });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('pending_user_transfer_start');
    expect((await w.getTransaction(s.id)).message).toBe('go');
    expect(
      (await json(sb, 'POST', `/control/transactions/${s.id}/advance`, { status: 'nonsense' }))
        .status,
    ).toBe(400);
    expect((await json(sb, 'PUT', '/control/scenario', { scenario: 'nope' })).status).toBe(400);
    expect((await json(sb, 'POST', '/control/payments', { from: 'x', amount: '1' })).status).toBe(
      400,
    );
  });
});

describe('callbacks', () => {
  it('signs on_change_callback requests with the SIGNING_KEY', async () => {
    const received: Array<{ headers: http.IncomingHttpHeaders; body: string }> = [];
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received.push({ headers: req.headers, body });
        res.end('ok');
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = (server.address() as AddressInfo).port;
    try {
      sb = await offlineSandbox();
      await setScenario('successful_deposit');
      const w = wallet(sb);
      const token = await w.authToken();
      const url = `http://127.0.0.1:${port}/cb`;
      const s = await json(
        sb,
        'POST',
        '/sep24/transactions/deposit/interactive',
        { asset_code: 'SBX', amount: '20', on_change_callback: url },
        { authorization: `Bearer ${token}` },
      );
      await w.completeInteractive(s.body.url, { amount: '20' });
      await waitUntil(async () =>
        received.some((r) => JSON.parse(r.body).transaction.status === 'completed')
          ? true
          : undefined,
      );
      for (const r of received) {
        const m = /t=(\d+), s=(.+)/.exec(String(r.headers.signature))!;
        const payload = Buffer.from(`${m[1]}.127.0.0.1:${port}.${r.body}`);
        expect(sb.ctx.keys.signing.verify(payload, Buffer.from(m[2]!, 'base64'))).toBe(true);
        expect(r.headers['x-stellar-signature']).toBe(r.headers.signature);
      }
      expect(received.map((r) => JSON.parse(r.body).transaction.status)).toEqual([
        'pending_user_transfer_start',
        'pending_anchor',
        'pending_stellar',
        'completed',
      ]);
    } finally {
      server.close();
    }
  });
});

describe('restart', () => {
  it('resumes scheduled steps after the server restarts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'anchor-sandbox-'));
    const keys = {
      signing: Keypair.random(),
      issuer: Keypair.random(),
      distribution: Keypair.random(),
    };
    const databaseUrl = join(dir, 'db.sqlite');
    try {
      sb = await offlineSandbox({ databaseUrl, keys });
      await setScenario('successful_deposit', 0.5);
      const signer = Keypair.random();
      const w = wallet(sb, { signer });
      const s = await w.start('deposit', { amount: '20' });
      await w.completeInteractive(s.url, { amount: '20' });
      expect((await w.getTransaction(s.id)).status).toBe('pending_user_transfer_start');
      await sb.close();
      sb = await offlineSandbox({ databaseUrl, keys });
      const w2 = wallet(sb, { signer });
      const done = await w2.waitFor(
        s.id,
        (t) => t.status === 'completed',
        () => {},
        20_000,
      );
      expect(done.status).toBe('completed');
    } finally {
      await sb.close();
      sb = undefined as unknown as Sandbox;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
