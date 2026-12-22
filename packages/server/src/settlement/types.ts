import type { IncomingPayment, SentPayment } from '../chain/types.ts';

export interface SendInput {
  /** G..., M... or C... */
  to: string;
  amountUnits: bigint;
  memo?: string;
  memoType?: 'id' | 'text' | 'hash';
}

export interface SetupReport {
  /** Human-readable lines describing what setup did, for the CLI. */
  steps: string[];
  /** SEP-45 web auth contract in use after setup, if any. */
  webAuthContractId?: string;
}

/** Moves SBX on the network (or pretends to, offline) and reports incoming payments. */
export interface Settlement {
  readonly mode: 'testnet' | 'offline';
  /** Fund keys, add trustlines, issue SBX and deploy contracts as needed. Idempotent. */
  setup(): Promise<SetupReport>;
  send(input: SendInput): Promise<SentPayment>;
  /** Create a G account with the minimum balance (SEP-24 "account does not exist"). */
  createAccount(account: string): Promise<SentPayment>;
  /** Start reporting payments into the distribution account. */
  watch(onPayment: (p: IncomingPayment) => Promise<void>): void;
  stop(): Promise<void>;
}
