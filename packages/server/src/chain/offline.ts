import type { AccountInfo, Chain } from './types.ts';

/**
 * Offline mode: no network at all. Accounts are treated as not existing (so SEP-10 checks the
 * master key), and every payment is simulated and labelled as such.
 */
export class OfflineChain implements Chain {
  readonly mode = 'offline' as const;
  private ledger = 1_000_000;
  private readonly startedAt = Date.now();

  async getAccount(_account: string): Promise<AccountInfo> {
    return { exists: false };
  }

  /** A ledger counter that advances every 5 seconds, like the real network. */
  async latestLedger(): Promise<number> {
    return this.ledger + Math.floor((Date.now() - this.startedAt) / 5000);
  }
}
