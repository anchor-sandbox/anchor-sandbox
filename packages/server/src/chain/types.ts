/** What the server needs to know from (or do on) the Stellar network. */
export interface AccountSigner {
  key: string;
  weight: number;
  type: string;
}

export interface AccountInfo {
  exists: boolean;
  thresholds?: { low_threshold: number; med_threshold: number; high_threshold: number };
  signers?: AccountSigner[];
  /** Whether the account holds a trustline to SBX. */
  trustsSbx?: boolean;
  /** Native balance in XLM, as a decimal string. */
  xlmBalance?: string;
}

/** A payment of SBX into the anchor's distribution account. */
export interface IncomingPayment {
  /** Unique id: transaction hash plus event index. */
  id: string;
  hash: string;
  ledger: number;
  at: number;
  from: string;
  /** Destination as paid: G..., M... (muxed) or C.... */
  to: string;
  amountUnits: bigint;
  memo?: string;
  memoType?: 'id' | 'text' | 'hash';
  muxedId?: string;
}

export interface SentPayment {
  hash: string;
  simulated: boolean;
}

export interface Chain {
  readonly mode: 'testnet' | 'offline';
  getAccount(account: string): Promise<AccountInfo>;
  latestLedger(): Promise<number>;
}
