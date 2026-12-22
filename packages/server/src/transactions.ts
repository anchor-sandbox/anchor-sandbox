import { randomBytes, randomUUID } from 'node:crypto';
import type { Kind, ScenarioId, Status } from '@anchor-sandbox/engine';

export interface RefundPayment {
  id: string;
  id_type: 'stellar' | 'external';
  amount: string;
  fee: string;
}

export interface FeeDetails {
  total: string;
  asset: string;
  breakdown?: Array<{ name: string; description?: string; amount: string }>;
}

export interface TimelineEntry {
  at: number;
  from: Status | null;
  to: Status;
  message?: string;
  /** "scenario", "inspector" or "payment" */
  by: string;
}

export interface ReceivedPayment {
  hash: string;
  amount: string;
  at: number;
  from: string;
  simulated: boolean;
}

/** A SEP-24 transaction as the sandbox stores it. */
export interface Tx {
  id: string;
  session: string;
  kind: Kind;
  status: Status;
  scenario: ScenarioId;
  /** Account from the JWT (G..., M... or C...). */
  account: string;
  /** Base account (G... or C...) from the JWT. */
  base: string;
  /** Memo from a SEP-10 JWT subject (shared accounts). */
  jwtMemo?: string;
  clientDomain?: string;
  assetCode: 'SBX';
  /** Amount the user asked for when starting, if any. */
  requestedAmount?: string;
  amountIn?: string;
  amountInAsset?: string;
  amountOut?: string;
  amountOutAsset?: string;
  amountFee?: string;
  feeDetails?: FeeDetails;
  quoteId?: string;
  startedAt: number;
  updatedAt: number;
  completedAt?: number;
  userActionRequiredBy?: number;
  statusEta?: number;
  stellarTransactionId?: string;
  externalTransactionId?: string;
  message?: string;
  kycVerified?: boolean;
  refunds?: { amount_refunded: string; amount_fee: string; payments: RefundPayment[] };
  /** Deposit: Stellar destination. Withdrawal: Stellar source. */
  stellarAccount: string;
  /** Deposit: off-chain source. Withdrawal: off-chain destination. */
  external?: string;
  depositMemo?: string;
  depositMemoType?: 'id' | 'text' | 'hash';
  withdrawAnchorAccount?: string;
  withdrawMemo?: string;
  withdrawMemoType?: 'id';
  /** Number used as the id memo (G wallets) or muxed id (contract wallets). */
  matchId?: string;
  lang: string;
  interactiveToken: string;
  interactiveExpiresAt: number;
  onChangeCallback?: string;
  callback?: string;
  callbackSent?: boolean;
  /** Customer details entered in the hosted form (fake by design). */
  form?: Record<string, string>;
  payments: ReceivedPayment[];
  timeline: TimelineEntry[];
  /** True when payments for this transaction were simulated (offline mode). */
  simulated: boolean;
  /** Next scheduled processor step, persisted so a restart can resume. */
  next?: { at: number; step: string };
}

export function newTxId(): string {
  return randomUUID();
}

export function newInteractiveToken(): string {
  return randomBytes(24).toString('base64url');
}

/** A random unsigned 63-bit integer as a decimal string: valid as a memo id and a muxed id. */
export function newMatchId(): string {
  const b = randomBytes(8);
  b[0] = b[0]! & 0x7f;
  const n = b.readBigUInt64BE(0);
  return (n === 0n ? 1n : n).toString();
}

const iso = (ms: number | undefined) => (ms === undefined ? undefined : new Date(ms).toISOString());

/** Serialise to the SEP-24 transaction object (Transaction History fields). */
export function toSep24(tx: Tx, publicUrl: string): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: tx.id,
    kind: tx.kind,
    status: tx.status,
    ...(tx.statusEta !== undefined ? { status_eta: tx.statusEta } : {}),
    ...(tx.kycVerified !== undefined ? { kyc_verified: tx.kycVerified } : {}),
    more_info_url: `${publicUrl}/interactive/status?transaction_id=${encodeURIComponent(tx.id)}`,
    amount_in: tx.amountIn ?? null,
    ...(tx.amountInAsset ? { amount_in_asset: tx.amountInAsset } : {}),
    amount_out: tx.amountOut ?? null,
    ...(tx.amountOutAsset ? { amount_out_asset: tx.amountOutAsset } : {}),
    amount_fee: tx.amountFee ?? null,
    ...(tx.feeDetails ? { amount_fee_asset: tx.feeDetails.asset, fee_details: tx.feeDetails } : {}),
    ...(tx.quoteId ? { quote_id: tx.quoteId } : {}),
    started_at: iso(tx.startedAt),
    updated_at: iso(tx.updatedAt),
    completed_at: iso(tx.completedAt) ?? null,
    ...(tx.userActionRequiredBy ? { user_action_required_by: iso(tx.userActionRequiredBy) } : {}),
    stellar_transaction_id: tx.stellarTransactionId ?? null,
    external_transaction_id: tx.externalTransactionId ?? null,
    message: tx.message ?? null,
    refunded: tx.status === 'refunded',
    ...(tx.refunds ? { refunds: tx.refunds } : {}),
    sandbox_simulated: tx.simulated,
  };
  if (tx.kind === 'deposit') {
    out.from = tx.external ?? null;
    out.to = tx.stellarAccount;
    if (tx.depositMemo) {
      out.deposit_memo = tx.depositMemo;
      out.deposit_memo_type = tx.depositMemoType ?? 'text';
    }
  } else {
    out.from = tx.stellarAccount;
    out.to = tx.external ?? null;
    // Published from the start on purpose: the wallet must still wait for
    // pending_user_transfer_start before paying (graded by sep24.withdraw_waits_for_transfer_start).
    out.withdraw_anchor_account = tx.withdrawAnchorAccount ?? null;
    out.withdraw_memo = tx.withdrawMemo ?? null;
    out.withdraw_memo_type = tx.withdrawMemo ? (tx.withdrawMemoType ?? 'id') : null;
  }
  return out;
}
