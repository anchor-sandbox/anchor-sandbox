import type { PaymentSender } from './payments.ts';

/** SEP-24 transaction as the wallet sees it. */
export interface Sep24Transaction {
  id: string;
  kind: 'deposit' | 'withdrawal';
  status: string;
  message?: string | null;
  amount_in?: string | null;
  amount_out?: string | null;
  amount_fee?: string | null;
  stellar_transaction_id?: string | null;
  withdraw_anchor_account?: string | null;
  withdraw_memo?: string | null;
  withdraw_memo_type?: string | null;
  more_info_url?: string;
  refunds?: unknown;
  [k: string]: unknown;
}

export const FINAL = new Set([
  'completed',
  'refunded',
  'expired',
  'error',
  'no_market',
  'too_small',
  'too_large',
]);

export interface TransferOptions {
  amount: string;
  quoteId?: string;
  /** Pays the withdrawal. Required for withdrawals. */
  payer?: PaymentSender;
  /** Called on pending_trust; should add the SBX trustline (testnet G wallets). */
  onPendingTrust?: () => Promise<void>;
  /** Give up after this long. Default 10 minutes. */
  timeoutMs?: number;
  /** Extra customer fields for the hosted form. Fake defaults otherwise. */
  fields?: Record<string, string>;
  /** Stop the hosted form as if the user closed the popup. */
  closePopup?: boolean;
}

export interface TransferResult {
  transaction: Sep24Transaction;
  statuses: string[];
  paymentHashes: string[];
}

/** Fake customer details the test wallet types into the hosted form. */
export const FAKE_FORM: Record<string, string> = {
  first_name: 'Ada',
  last_name: 'Sandbox',
  email_address: 'ada@example.com',
  bank_name: 'Sandbox Bank',
  bank_account_number: '000123456789',
  address: '1 Test Street, Testville',
  birth_date: '1990-01-01',
};
