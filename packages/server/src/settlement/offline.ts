import { randomBytes } from 'node:crypto';
import type { IncomingPayment, SentPayment } from '../chain/types.ts';
import type { SendInput, Settlement, SetupReport } from './types.ts';

/** Offline mode: nothing touches the network; every hash is prefixed "simulated-". */
export class OfflineSettlement implements Settlement {
  readonly mode = 'offline' as const;
  private handler?: (p: IncomingPayment) => Promise<void>;
  readonly sent: Array<SendInput & { hash: string }> = [];

  async setup(): Promise<SetupReport> {
    return { steps: ['offline mode: no network setup; every payment is simulated'] };
  }

  private hash(): string {
    return `simulated-${randomBytes(28).toString('hex')}`;
  }

  async send(input: SendInput): Promise<SentPayment> {
    const hash = this.hash();
    this.sent.push({ ...input, hash });
    return { hash, simulated: true };
  }

  async createAccount(_account: string): Promise<SentPayment> {
    return { hash: this.hash(), simulated: true };
  }

  watch(onPayment: (p: IncomingPayment) => Promise<void>): void {
    this.handler = onPayment;
  }

  /** Inject a payment as if it had arrived on the network (control API, offline only). */
  async simulateIncoming(
    p: Omit<IncomingPayment, 'id' | 'hash' | 'ledger' | 'at'>,
  ): Promise<IncomingPayment> {
    const hash = this.hash();
    const full: IncomingPayment = { ...p, id: `${hash}-0`, hash, ledger: 0, at: Date.now() };
    if (!this.handler) throw new Error('settlement is not watching');
    await this.handler(full);
    return full;
  }

  async stop(): Promise<void> {
    this.handler = undefined;
  }
}
