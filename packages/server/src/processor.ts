import {
  AMOUNT_LIMITS,
  TIMINGS,
  add,
  assertTransition,
  cmp,
  dec,
  format,
  fromUnits,
  getScenario,
  isFinal,
  mul,
  rescale,
  scaled,
  sub,
  toUnits,
  type ScenarioId,
  type Status,
} from '@anchor-sandbox/engine';
import {
  StrKey,
  encodeMuxedAccount,
  encodeMuxedAccountToAddress,
  extractBaseAddress,
} from '@stellar/stellar-sdk';
import { randomBytes } from 'node:crypto';
import { sendCallback } from './callbacks.ts';
import type { IncomingPayment } from './chain/types.ts';
import { isLocalDomain } from './config.ts';
import type { Ctx } from './context.ts';
import type { Session } from './sessions.ts';
import type { Settlement } from './settlement/types.ts';
import { newMatchId, toSep24, type Tx } from './transactions.ts';

export const FEE_FIXED = '0.10';
export const FEE_RATE = '0.01';
const TRUST_POLL_MS = 5_000;
const TRUST_WINDOW_MS = 30 * 60_000;
const WITHDRAW_WINDOW_MS = 10 * 60_000;

export function feeFor(amount: string, decimals: number): string {
  return fixed(add(dec(FEE_FIXED), mul(dec(FEE_RATE), dec(amount))), decimals, 'up');
}

export interface Quote {
  id: string;
  session: string;
  account: string;
  expires_at: string;
  price: string;
  total_price: string;
  sell_asset: string;
  sell_amount: string;
  buy_asset: string;
  buy_amount: string;
  fee: {
    total: string;
    asset: string;
    details?: Array<{ name: string; description?: string; amount: string }>;
  };
  sell_delivery_method?: string;
  buy_delivery_method?: string;
  context: string;
  created_at: string;
}

/** Drives SEP-24 transactions through the active scenario, on a timer that survives restarts. */
export class Processor {
  private readonly ctx: Ctx;
  readonly settlement: Settlement;
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly locks = new Map<string, Promise<unknown>>();
  private stopped = false;

  constructor(ctx: Ctx, settlement: Settlement) {
    this.ctx = ctx;
    this.settlement = settlement;
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.settlement.watch((p) => this.paymentReceived(p));
    for (const { doc } of await this.ctx.store.listAll<Tx>('transactions')) {
      if (!isFinal(doc.status) && doc.next)
        this.arm(doc.id, doc.next.step, Math.max(0, doc.next.at - Date.now()));
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    await this.settlement.stop();
    await Promise.allSettled([...this.locks.values()]);
  }

  // ---- storage ---------------------------------------------------------------------------

  async get(id: string): Promise<Tx | undefined> {
    return this.ctx.store.get<Tx>('transactions', id);
  }

  async save(tx: Tx): Promise<void> {
    tx.updatedAt = Date.now();
    await this.ctx.store.put('transactions', tx.id, tx.session, tx);
  }

  async list(session: string): Promise<Tx[]> {
    return this.ctx.store.list<Tx>('transactions', session, 1000);
  }

  /** Serialise work per transaction so timers, payments and buttons never interleave. */
  private withLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(id) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const settled = run.catch(() => undefined);
    this.locks.set(id, settled);
    void settled.then(() => {
      if (this.locks.get(id) === settled) this.locks.delete(id);
    });
    return run;
  }

  private session(tx: Tx): Promise<Session | undefined> {
    return this.ctx.sessions.get(tx.session);
  }

  private async delay(tx: Tx, ms: number): Promise<number> {
    const s = await this.session(tx);
    return scaled(ms, s?.config ?? { timeScale: 1 });
  }

  // ---- status changes --------------------------------------------------------------------

  async move(tx: Tx, to: Status, opts: { message?: string; by?: string } = {}): Promise<Tx> {
    assertTransition(tx.kind, tx.status, to);
    const from = tx.status;
    const now = Date.now();
    tx.status = to;
    tx.message = opts.message ?? tx.message;
    if (to === 'completed' || to === 'refunded') tx.completedAt = now;
    if (to !== 'pending_user_transfer_start' && to !== 'incomplete')
      tx.userActionRequiredBy = undefined;
    if (isFinal(to)) {
      tx.next = undefined;
      tx.statusEta = undefined;
      const t = this.timers.get(tx.id);
      if (t) clearTimeout(t);
      this.timers.delete(tx.id);
    }
    tx.timeline.push({
      at: now,
      from,
      to,
      by: opts.by ?? 'scenario',
      ...(opts.message ? { message: opts.message } : {}),
    });
    await this.save(tx);
    await this.ctx.recorder.observe(tx.session, {
      type: 'status_change',
      at: now,
      txId: tx.id,
      kind: tx.kind,
      from,
      to,
    });
    if (tx.onChangeCallback && tx.onChangeCallback !== 'postMessage')
      void this.callback(tx, tx.onChangeCallback, 'on_change_callback');
    return tx;
  }

  async callback(tx: Tx, url: string, kind: string): Promise<void> {
    const local = isLocalDomain(this.ctx.config.homeDomain);
    const r = await sendCallback(
      this.ctx.keys.signing,
      url,
      { transaction: toSep24(tx, this.ctx.config.publicUrl) },
      local,
    );
    await this.ctx.recorder.note(tx.session, 'callback', { txId: tx.id, kind, ...r });
  }

  private async schedule(tx: Tx, step: string, ms: number): Promise<void> {
    const wait = await this.delay(tx, ms);
    tx.next = { at: Date.now() + wait, step };
    await this.save(tx);
    this.arm(tx.id, step, wait);
  }

  private arm(id: string, step: string, ms: number): void {
    const prev = this.timers.get(id);
    if (prev) clearTimeout(prev);
    if (this.stopped) return;
    this.timers.set(
      id,
      setTimeout(() => {
        this.timers.delete(id);
        void this.withLock(id, () => this.run(id, step)).catch(async (e) => {
          const tx = await this.get(id);
          if (tx)
            await this.ctx.recorder.note(tx.session, 'processor_error', {
              txId: id,
              step,
              error: (e as Error).message,
            });
        });
      }, ms),
    );
  }

  private async run(id: string, step: string): Promise<void> {
    const tx = await this.get(id);
    if (!tx || isFinal(tx.status) || tx.next?.step !== step) return;
    tx.next = undefined;
    switch (step) {
      case 'expire':
        if (
          ['incomplete', 'pending_user_transfer_start', 'pending_user', 'pending_trust'].includes(
            tx.status,
          )
        ) {
          await this.move(tx, 'expired', {
            message:
              tx.status === 'incomplete'
                ? 'The interactive form was not completed in time.'
                : tx.status === 'pending_trust'
                  ? 'The SBX trustline was not added in time.'
                  : 'No funds arrived before the deadline.',
          });
        }
        return;
      case 'funds_arrive':
        return this.depositFundsArrive(tx);
      case 'release':
        await this.move(tx, 'pending_anchor', { message: 'Review finished; processing resumes.' });
        return this.schedule(tx, 'continue', TIMINGS.anchorProcessing);
      case 'continue':
        return tx.kind === 'deposit' ? this.deliverDeposit(tx) : this.sendOffChain(tx);
      case 'trust_check':
        return this.trustCheck(tx);
      case 'external_done':
        tx.externalTransactionId = tx.externalTransactionId ?? bankRef();
        await this.move(tx, 'completed', { message: 'Funds paid out to the (fake) bank account.' });
        return;
      default:
        return;
    }
  }

  // ---- creation and the interactive form -------------------------------------------------

  async created(tx: Tx): Promise<void> {
    if (tx.kind === 'withdrawal') await this.assignWithdrawDestination(tx);
    await this.save(tx);
    await this.ctx.recorder.observe(tx.session, {
      type: 'status_change',
      at: tx.startedAt,
      txId: tx.id,
      kind: tx.kind,
      from: null,
      to: 'incomplete',
    });
    const window =
      getScenario(tx.scenario).transfer === 'abandon_popup'
        ? TIMINGS.popupAbandonWindow
        : TIMINGS.incompleteWindow;
    await this.schedule(tx, 'expire', window);
  }

  /** The user finished the hosted form. */
  async interactiveCompleted(
    id: string,
    input: {
      amount: string;
      form: Record<string, string>;
      customerRejected: boolean;
      quote?: Quote;
      scenario: ScenarioId;
    },
  ): Promise<Tx> {
    return this.withLock(id, async () => {
      const tx = await this.get(id);
      if (!tx) throw new Error('transaction not found');
      if (tx.status !== 'incomplete') throw new Error(`transaction is already ${tx.status}`);
      tx.scenario = input.scenario;
      await this.ctx.recorder.observe(tx.session, {
        type: 'interactive',
        at: Date.now(),
        txId: tx.id,
        event: 'completed',
      });
      const scenario = getScenario(tx.scenario);
      tx.form = input.form;
      tx.external = maskedBank(input.form);
      const amount = input.quote ? input.quote.sell_amount : input.amount;
      tx.requestedAmount = amount;
      if (input.customerRejected) {
        tx.kycVerified = false;
        return this.move(tx, 'error', {
          message: 'The customer was rejected by KYC review (sandbox scenario customer_rejected).',
        });
      }
      tx.kycVerified = true;
      if (scenario.id === 'amount_too_small') {
        return this.move(tx, 'too_small', {
          message: `Refused as too small by the sandbox scenario amount_too_small (${amount} requested; normal minimum ${AMOUNT_LIMITS.min}).`,
        });
      }
      if (scenario.id === 'amount_too_large') {
        return this.move(tx, 'too_large', {
          message: `Refused as too large by the sandbox scenario amount_too_large (${amount} requested; normal maximum ${AMOUNT_LIMITS.max}).`,
        });
      }
      if (cmp(dec(amount), dec(AMOUNT_LIMITS.min)) < 0) {
        return this.move(tx, 'too_small', {
          message: `The minimum is ${AMOUNT_LIMITS.min} SBX; ${amount} was requested.`,
        });
      }
      if (cmp(dec(amount), dec(AMOUNT_LIMITS.max)) > 0) {
        return this.move(tx, 'too_large', {
          message: `The maximum is ${AMOUNT_LIMITS.max} SBX; ${amount} was requested.`,
        });
      }
      this.applyAmounts(tx, amount, input.quote);
      const now = Date.now();
      if (tx.kind === 'deposit') {
        const window = await this.delay(tx, TIMINGS.userActionWindow);
        tx.userActionRequiredBy = now + window;
        await this.move(tx, 'pending_user_transfer_start', {
          message: `Send ${tx.amountIn} ${tx.amountInAsset === 'iso4217:EUR' ? 'EUR' : 'USD'} to the (fake) bank account shown on the status page.`,
        });
        if (scenario.transfer === 'expire_waiting_for_user')
          await this.schedule(tx, 'expire', TIMINGS.userActionWindow);
        else await this.schedule(tx, 'funds_arrive', TIMINGS.fiatArrives);
      } else {
        const windowMs =
          scenario.id === 'wrong_memo' ? TIMINGS.userActionWindow : WITHDRAW_WINDOW_MS;
        let expireAt = now + (await this.delay(tx, windowMs));
        // A quoted withdrawal must be paid before the quote expires.
        if (input.quote) expireAt = Math.min(expireAt, Date.parse(input.quote.expires_at));
        tx.userActionRequiredBy = expireAt;
        await this.move(tx, 'pending_user_transfer_start', {
          message: `Send exactly ${tx.amountIn} SBX to ${tx.withdrawAnchorAccount}${tx.withdrawMemo ? ` with memo ${tx.withdrawMemo} (type id)` : ''}.`,
        });
        tx.next = { at: expireAt, step: 'expire' };
        await this.save(tx);
        this.arm(tx.id, 'expire', Math.max(0, expireAt - Date.now()));
      }
      if (tx.callback && tx.callback !== 'postMessage' && !tx.callbackSent) {
        tx.callbackSent = true;
        await this.save(tx);
        void this.callback(tx, tx.callback, 'callback');
      }
      return tx;
    });
  }

  /**
   * Withdrawal destination, published from the start: SEP-24 lets an anchor fill these early,
   * and a wallet must still wait for pending_user_transfer_start before paying.
   * G wallets pay the distribution account with an id memo; contract wallets cannot attach a
   * memo, so they pay a muxed M... address carrying the same id.
   */
  private async assignWithdrawDestination(tx: Tx): Promise<void> {
    const base = this.ctx.keys.distribution.publicKey();
    tx.matchId = await this.newMatch(tx);
    if (StrKey.isValidContract(extractBaseAddress(tx.stellarAccount))) {
      tx.withdrawAnchorAccount = encodeMuxedAccountToAddress(encodeMuxedAccount(base, tx.matchId));
    } else {
      tx.withdrawAnchorAccount = base;
      tx.withdrawMemo = tx.matchId;
      tx.withdrawMemoType = 'id';
    }
  }

  private async newMatch(tx: Tx): Promise<string> {
    for (;;) {
      const id = newMatchId();
      if (await this.ctx.store.insertOnce('memo_index', id, tx.session, { txId: tx.id })) return id;
    }
  }

  /** The hosted page was closed (or closed itself in popup_closed) before the form was finished. */
  async interactiveClosed(id: string, scenario?: ScenarioId): Promise<void> {
    await this.withLock(id, async () => {
      const tx = await this.get(id);
      if (!tx || tx.status !== 'incomplete') return;
      await this.ctx.recorder.observe(tx.session, {
        type: 'interactive',
        at: Date.now(),
        txId: id,
        event: 'closed_early',
      });
      if (scenario && scenario !== tx.scenario) {
        tx.scenario = scenario;
        await this.save(tx);
      }
      if (getScenario(tx.scenario).transfer === 'abandon_popup')
        await this.schedule(tx, 'expire', TIMINGS.popupAbandonWindow);
    });
  }

  async interactiveOpened(tx: Tx): Promise<void> {
    await this.ctx.recorder.observe(tx.session, {
      type: 'interactive',
      at: Date.now(),
      txId: tx.id,
      event: 'opened',
    });
  }

  private applyAmounts(tx: Tx, amount: string, quote?: Quote): void {
    if (quote) {
      tx.amountIn = quote.sell_amount;
      tx.amountInAsset = quote.sell_asset;
      tx.amountOut = quote.buy_amount;
      tx.amountOutAsset = quote.buy_asset;
      tx.amountFee = quote.fee.total;
      tx.feeDetails = {
        total: quote.fee.total,
        asset: quote.fee.asset,
        ...(quote.fee.details ? { breakdown: quote.fee.details } : {}),
      };
      return;
    }
    const sbx = this.ctx.sbx.id;
    if (tx.kind === 'deposit') {
      const a = fixed(dec(amount), 2, 'down');
      const fee = feeFor(a, 2);
      tx.amountIn = a;
      tx.amountInAsset = 'iso4217:USD';
      tx.amountFee = fee;
      tx.amountOut = fixed(sub(dec(a), dec(fee)), 2);
      tx.amountOutAsset = sbx;
      tx.feeDetails = { total: fee, asset: 'iso4217:USD', breakdown: feeBreakdown(fee, 2) };
    } else {
      const a = fixed(dec(amount), 7, 'down');
      const fee = feeFor(a, 7);
      tx.amountIn = a;
      tx.amountInAsset = sbx;
      tx.amountFee = fee;
      tx.amountOut = fixed(sub(dec(a), dec(fee)), 2, 'down');
      tx.amountOutAsset = 'iso4217:USD';
      tx.feeDetails = { total: fee, asset: sbx, breakdown: feeBreakdown(fee, 7) };
    }
  }

  // ---- deposits --------------------------------------------------------------------------

  private async depositFundsArrive(tx: Tx): Promise<void> {
    tx.externalTransactionId = bankRef();
    await this.move(tx, 'pending_anchor', { message: 'The (simulated) bank transfer arrived.' });
    await this.afterFundsReceived(tx);
  }

  private async afterFundsReceived(tx: Tx): Promise<void> {
    const outcome = getScenario(tx.scenario).transfer;
    if (outcome === 'hold_then_release' && !tx.timeline.some((t) => t.to === 'on_hold')) {
      await this.move(tx, 'on_hold', {
        message: 'Held for a compliance review (sandbox scenario on_hold).',
      });
      tx.statusEta = Math.round((await this.delay(tx, TIMINGS.hold)) / 1000);
      return this.schedule(tx, 'release', TIMINGS.hold);
    }
    if (outcome === 'full_refund') return this.refundFull(tx);
    if (outcome === 'error') {
      await this.move(tx, 'error', {
        message:
          'The bank returned the transfer: the destination account is closed (sandbox scenario error_message).',
      });
      return;
    }
    if (outcome === 'stuck_then_complete') {
      tx.statusEta = Math.round((await this.delay(tx, TIMINGS.stuck)) / 1000);
      tx.message = 'Processing is taking longer than usual.';
      if (tx.kind === 'withdrawal') {
        await this.move(tx, 'pending_external', {
          message: 'Waiting for the (fake) bank to confirm. This takes a while.',
        });
        return this.schedule(tx, 'external_done', TIMINGS.stuck);
      }
      return this.schedule(tx, 'continue', TIMINGS.stuck);
    }
    return this.schedule(tx, 'continue', TIMINGS.anchorProcessing);
  }

  private async deliverDeposit(tx: Tx): Promise<void> {
    const scenario = getScenario(tx.scenario);
    if (scenario.transfer === 'partial_refund' && !tx.refunds) {
      const part = partOf(tx.amountIn!, 2);
      tx.refunds = {
        amount_refunded: part,
        amount_fee: '0',
        payments: [{ id: bankRef(), id_type: 'external', amount: part, fee: '0' }],
      };
      tx.amountOut = fixed(sub(dec(tx.amountOut!), dec(part)), 2);
      tx.message = `Refunded ${part} to the (fake) bank account; delivering the rest.`;
    }
    const dest = tx.stellarAccount;
    const base = extractBaseAddress(dest);
    const offline = this.settlement.mode === 'offline';
    if (StrKey.isValidEd25519PublicKey(base)) {
      if (offline) {
        if (
          (scenario.id === 'missing_trustline' || scenario.id === 'account_missing') &&
          tx.status !== 'pending_trust'
        ) {
          await this.move(tx, 'pending_trust', {
            message: `Simulated: the account ${scenario.id === 'account_missing' ? 'was created and ' : ''}needs an SBX trustline.`,
          });
          return this.schedule(tx, 'trust_check', 10_000);
        }
      } else {
        const info = await this.ctx.chain.getAccount(base);
        if (!info.exists) {
          const created = await this.settlement.createAccount(base);
          await this.move(tx, 'pending_trust', {
            message: `Created account ${base} with 2.01 XLM (transaction ${created.hash}). Add an SBX trustline to receive the deposit.`,
          });
          return this.schedule(tx, 'trust_check', TRUST_POLL_MS);
        }
        if (!info.trustsSbx) {
          if (tx.status !== 'pending_trust')
            await this.move(tx, 'pending_trust', {
              message: `Add a trustline to SBX (issuer ${this.ctx.sbx.issuer}) to receive this deposit.`,
            });
          return this.schedule(tx, 'trust_check', TRUST_POLL_MS);
        }
      }
    }
    await this.payDeposit(tx);
  }

  private async trustCheck(tx: Tx): Promise<void> {
    const started = tx.timeline.findLast((t) => t.to === 'pending_trust')?.at ?? Date.now();
    if (this.settlement.mode === 'offline') return this.payDeposit(tx);
    const info = await this.ctx.chain.getAccount(extractBaseAddress(tx.stellarAccount));
    if (info.exists && info.trustsSbx) return this.payDeposit(tx);
    if (Date.now() - started > TRUST_WINDOW_MS) {
      await this.move(tx, 'expired', { message: 'The SBX trustline was not added in time.' });
      return;
    }
    return this.schedule(tx, 'trust_check', TRUST_POLL_MS);
  }

  private async payDeposit(tx: Tx): Promise<void> {
    const session = await this.session(tx);
    const units = toUnits(tx.amountOut!);
    if (this.ctx.config.hosted && session) {
      const issued = BigInt(session.sbxIssuedUnits) + units;
      if (issued > toUnits(this.ctx.config.limits.maxSbxPerSession)) {
        await this.move(tx, 'error', {
          message: `The hosted demo gives out at most ${this.ctx.config.limits.maxSbxPerSession} SBX per session. Run AnchorSandbox locally for more.`,
        });
        return;
      }
    }
    await this.move(tx, 'pending_stellar', { message: 'Sending SBX on Stellar testnet.' });
    try {
      const sent = await this.settlement.send({
        to: tx.stellarAccount,
        amountUnits: units,
        ...(tx.depositMemo ? { memo: tx.depositMemo, memoType: tx.depositMemoType ?? 'text' } : {}),
      });
      tx.stellarTransactionId = sent.hash;
      if (session) {
        session.sbxIssuedUnits = (BigInt(session.sbxIssuedUnits) + units).toString();
        await this.ctx.sessions.save(session);
      }
      await this.move(tx, 'completed', {
        message: sent.simulated
          ? `Simulated payment of ${tx.amountOut} SBX (offline mode).`
          : `Sent ${tx.amountOut} SBX.`,
      });
    } catch (e) {
      const msg = (e as Error).message;
      if (/no_trust|op_no_trust/.test(msg)) {
        await this.move(tx, 'pending_trust', {
          message: 'The SBX trustline disappeared; add it again to receive the deposit.',
        });
        return this.schedule(tx, 'trust_check', TRUST_POLL_MS);
      }
      await this.move(tx, 'error', { message: `The SBX payment failed: ${msg}` });
    }
  }

  // ---- withdrawals -----------------------------------------------------------------------

  /** Handle a payment of SBX into the distribution account. */
  async paymentReceived(p: IncomingPayment): Promise<void> {
    const amount = fixed(dec(fromUnits(p.amountUnits)), 7);
    const simulated = this.settlement.mode === 'offline';
    const base = {
      type: 'payment' as const,
      at: p.at,
      from: p.from,
      to: p.to,
      amount,
      hash: p.hash,
      simulated,
      ...(p.memo ? { memo: p.memo } : {}),
      ...(p.muxedId ? { muxedId: p.muxedId } : {}),
    };
    const index = p.muxedId
      ? await this.ctx.store.get<{ txId: string }>('memo_index', p.muxedId)
      : undefined;
    const tx = index ? await this.get(index.txId) : undefined;
    if (!tx || tx.kind !== 'withdrawal' || (p.memoType && p.memoType !== 'id')) {
      const senderSession = await this.ctx.sessions.forAccount(p.from);
      const open = (await this.list(senderSession.id)).filter(
        (t) =>
          t.kind === 'withdrawal' &&
          extractBaseAddress(t.stellarAccount) === extractBaseAddress(p.from) &&
          !isFinal(t.status),
      );
      await this.ctx.recorder.observe(senderSession.id, {
        ...base,
        matched: false,
        candidateTxIds: open.map((t) => t.id),
      });
      await this.bounce(senderSession.id, p, 'No transaction matches this memo or muxed id.');
      return;
    }
    await this.withLock(tx.id, async () => {
      const fresh = (await this.get(tx.id))!;
      const expected = {
        to: fresh.withdrawAnchorAccount ?? '',
        ...(fresh.withdrawMemo ? { memo: fresh.withdrawMemo, memoType: 'id' } : {}),
        amount: fresh.amountIn ?? '',
      };
      const duplicate = fresh.payments.length > 0;
      await this.ctx.recorder.observe(fresh.session, {
        ...base,
        txId: fresh.id,
        matched: true,
        expected,
        statusAtReceipt: fresh.status,
        ...(duplicate ? { duplicate: true } : {}),
      });
      if (duplicate)
        return this.bounce(
          fresh.session,
          p,
          `Transaction ${fresh.id} was already paid; returning the extra payment.`,
          fresh,
        );
      if (fresh.status === 'incomplete' || fresh.status === 'pending_user') {
        return this.bounce(
          fresh.session,
          p,
          'The payment arrived before the anchor asked for it (status was still incomplete).',
          fresh,
        );
      }
      if (fresh.status !== 'pending_user_transfer_start') {
        return this.bounce(
          fresh.session,
          p,
          `The transaction is ${fresh.status}; returning the payment.`,
          fresh,
        );
      }
      fresh.payments.push({ hash: p.hash, amount, at: p.at, from: p.from, simulated });
      fresh.stellarTransactionId = p.hash;
      if (fresh.amountIn !== amount) {
        // The wallet paid a different amount: use what actually arrived.
        fresh.amountIn = amount;
        fresh.amountFee = feeFor(amount, 7);
        fresh.amountOut = fixed(sub(dec(amount), dec(fresh.amountFee)), 2, 'down');
        fresh.feeDetails = {
          total: fresh.amountFee,
          asset: this.ctx.sbx.id,
          breakdown: feeBreakdown(fresh.amountFee, 7),
        };
      }
      if (fresh.quoteId) {
        const quote = await this.ctx.store.get<Quote>('quotes', fresh.quoteId);
        if (quote && Date.parse(quote.expires_at) < p.at) {
          await this.save(fresh);
          return this.refundFull(
            fresh,
            `The quote expired at ${quote.expires_at} before the payment arrived; the payment was refunded.`,
          );
        }
      }
      await this.move(fresh, 'pending_anchor', {
        message: `Received ${amount} SBX (transaction ${p.hash}).`,
        by: 'payment',
      });
      await this.afterFundsReceived(fresh);
    });
  }

  private async bounce(
    session: string,
    p: IncomingPayment,
    reason: string,
    tx?: Tx,
  ): Promise<void> {
    try {
      const sent = await this.settlement.send({ to: p.from, amountUnits: p.amountUnits });
      await this.ctx.recorder.note(session, 'payment_returned', {
        hash: p.hash,
        refund: sent.hash,
        from: p.from,
        amount: fixed(dec(fromUnits(p.amountUnits)), 7),
        reason,
        ...(tx ? { txId: tx.id } : {}),
      });
    } catch (e) {
      await this.ctx.recorder.note(session, 'payment_return_failed', {
        hash: p.hash,
        reason,
        error: (e as Error).message,
      });
    }
  }

  private async sendOffChain(tx: Tx): Promise<void> {
    if (getScenario(tx.scenario).transfer === 'partial_refund' && !tx.refunds) {
      const part = partOf(tx.amountIn!, 7);
      const sent = await this.settlement.send({
        to: tx.payments[0]?.from ?? tx.stellarAccount,
        amountUnits: toUnits(part),
      });
      tx.refunds = {
        amount_refunded: part,
        amount_fee: '0',
        payments: [{ id: sent.hash, id_type: 'stellar', amount: part, fee: '0' }],
      };
      const net = sub(dec(tx.amountIn!), dec(part));
      tx.amountOut = fixed(sub(net, dec(feeFor(format(net), 7))), 2, 'down');
      tx.message = `Refunded ${part} SBX on Stellar (transaction ${sent.hash}); paying out the rest.`;
    }
    await this.move(tx, 'pending_external', {
      message: tx.message ?? 'Paying out to the (fake) bank account.',
    });
    return this.schedule(tx, 'external_done', TIMINGS.external);
  }

  private async refundFull(tx: Tx, message?: string): Promise<void> {
    if (tx.kind === 'withdrawal') {
      const payment = tx.payments[0];
      const amount = payment?.amount ?? tx.amountIn!;
      const sent = await this.settlement.send({
        to: payment?.from ?? tx.stellarAccount,
        amountUnits: toUnits(amount),
      });
      tx.refunds = {
        amount_refunded: amount,
        amount_fee: '0',
        payments: [{ id: sent.hash, id_type: 'stellar', amount, fee: '0' }],
      };
    } else {
      tx.refunds = {
        amount_refunded: tx.amountIn!,
        amount_fee: '0',
        payments: [{ id: bankRef(), id_type: 'external', amount: tx.amountIn!, fee: '0' }],
      };
    }
    tx.amountOut = '0.00';
    await this.move(tx, 'refunded', {
      message: message ?? 'The full amount was refunded (sandbox scenario full_refund).',
    });
  }

  // ---- inspector controls ----------------------------------------------------------------

  /** Push a transaction to a chosen status from the inspector. Invalid changes are refused. */
  async advance(id: string, to: Status, message?: string): Promise<Tx> {
    return this.withLock(id, async () => {
      const tx = await this.get(id);
      if (!tx) throw new Error('transaction not found');
      tx.next = undefined;
      const t = this.timers.get(id);
      if (t) clearTimeout(t);
      this.timers.delete(id);
      return this.move(tx, to, {
        message: message ?? `Moved to ${to} from the inspector.`,
        by: 'inspector',
      });
    });
  }
}

/** Round to a fixed number of decimals and print them all (SBX 7, fiat 2). */
function fixed(
  a: ReturnType<typeof dec>,
  decimals: number,
  rounding: 'down' | 'up' | 'half-up' = 'half-up',
): string {
  return format(rescale(a, decimals, rounding), decimals);
}

function bankRef(): string {
  return `SBXBANK-${randomBytes(5).toString('hex').toUpperCase()}`;
}

function maskedBank(form: Record<string, string>): string {
  const acct = form.bank_account_number ?? '000123456789';
  return `${form.bank_name ?? 'Sandbox Bank'} ****${acct.slice(-4)}`;
}

/** A quarter of an amount, rounded down to `decimals`, used for partial refunds. */
function partOf(amount: string, decimals: number): string {
  return fixed(mul(dec(amount), dec('0.25')), decimals, 'down');
}

function feeBreakdown(total: string, decimals: number) {
  const fixedFee = fixed(dec(FEE_FIXED), decimals, 'up');
  return [
    { name: 'Fixed fee', amount: fixedFee },
    {
      name: 'Service fee',
      description: '1% of the amount',
      amount: fixed(sub(dec(total), dec(fixedFee)), decimals),
    },
  ];
}
