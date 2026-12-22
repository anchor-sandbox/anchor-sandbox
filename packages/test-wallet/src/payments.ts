import {
  Asset,
  BASE_FEE,
  Keypair,
  Memo,
  Operation,
  TransactionBuilder,
  rpc,
  type Transaction,
} from '@stellar/stellar-sdk';

export interface PaymentRequest {
  /** Destination as the anchor gave it: G... or M... */
  to: string;
  /** Decimal amount with up to 7 places. */
  amount: string;
  memo?: string;
  memoType?: 'id' | 'text' | 'hash';
}

/** Sends the wallet's SBX payment for a withdrawal. Returns the transaction hash. */
export interface PaymentSender {
  pay(p: PaymentRequest): Promise<string>;
}

/** Offline sandbox: ask the sandbox to pretend the payment happened (control API). */
export class OfflinePaymentSender implements PaymentSender {
  private readonly baseUrl: string;
  private readonly from: string;
  private readonly fetchImpl: typeof fetch;
  constructor(opts: { baseUrl: string; from: string; fetch?: typeof fetch }) {
    this.baseUrl = opts.baseUrl;
    this.from = opts.from;
    this.fetchImpl = opts.fetch ?? fetch;
  }

  async pay(p: PaymentRequest): Promise<string> {
    const body: Record<string, string> = { from: this.from, amount: p.amount };
    if (p.to.startsWith('M')) {
      const { MuxedAccount } = await import('@stellar/stellar-sdk');
      body.muxed_id = MuxedAccount.fromAddress(p.to, '0').id();
    } else if (p.memo) {
      body.memo = p.memo;
      body.memo_type = p.memoType ?? 'text';
    }
    const res = await this.fetchImpl(`${this.baseUrl}/control/payments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as { hash?: string; error?: string };
    if (!res.ok || !json.hash)
      throw new Error(`simulated payment refused: ${json.error ?? res.status}`);
    return json.hash;
  }
}

/** Classic account helper on testnet: payments, trustlines and funding through Stellar RPC. */
export class TestnetAccount implements PaymentSender {
  readonly keypair: Keypair;
  readonly server: rpc.Server;
  readonly passphrase: string;
  readonly asset: Asset;

  constructor(opts: { keypair: Keypair; rpcUrl: string; passphrase: string; asset: Asset }) {
    this.keypair = opts.keypair;
    this.server = new rpc.Server(opts.rpcUrl, { allowHttp: opts.rpcUrl.startsWith('http://') });
    this.passphrase = opts.passphrase;
    this.asset = opts.asset;
  }

  async fund(): Promise<void> {
    try {
      await this.server.getAccount(this.keypair.publicKey());
    } catch {
      await this.server.fundAddress(this.keypair.publicKey());
    }
  }

  private async submit(build: (b: TransactionBuilder) => TransactionBuilder): Promise<string> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 5; attempt++) {
      const account = await this.server.getAccount(this.keypair.publicKey());
      const tx: Transaction = build(
        new TransactionBuilder(account, {
          fee: (Number(BASE_FEE) * 10).toString(),
          networkPassphrase: this.passphrase,
        }),
      )
        .setTimeout(60)
        .build();
      tx.sign(this.keypair);
      const sent = await this.server.sendTransaction(tx);
      if (sent.status === 'ERROR') {
        // Usually tx_bad_seq because RPC has not caught up with our previous transaction yet.
        lastError = new Error(
          `transaction refused: ${sent.errorResult?.toXdr('base64') ?? 'unknown error'}`,
        );
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      const done = await this.server.pollTransaction(sent.hash, { attempts: 30 });
      if (done.status !== 'SUCCESS')
        throw new Error(`transaction ${sent.hash} failed: ${done.status}`);
      return sent.hash;
    }
    throw lastError instanceof Error ? lastError : new Error('could not submit');
  }

  async addTrustline(): Promise<string> {
    return this.submit((b) => b.addOperation(Operation.changeTrust({ asset: this.asset })));
  }

  async pay(p: PaymentRequest): Promise<string> {
    return this.submit((b) => {
      b.addOperation(Operation.payment({ destination: p.to, asset: this.asset, amount: p.amount }));
      if (p.memo && !p.to.startsWith('M')) {
        const m =
          p.memoType === 'id'
            ? Memo.id(p.memo)
            : p.memoType === 'hash'
              ? Memo.hash(Buffer.from(p.memo, 'base64').toString('hex'))
              : Memo.text(p.memo);
        b.addMemo(m);
      }
      return b;
    });
  }
}
