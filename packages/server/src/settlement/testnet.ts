import {
  Account,
  Address,
  Asset,
  Keypair,
  Memo,
  Operation,
  StrKey,
  Transaction,
  TransactionBuilder,
  hash,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { randomBytes } from 'node:crypto';
import type { IncomingPayment, SentPayment } from '../chain/types.ts';
import type { Store } from '../store/index.ts';
import type { SendInput, Settlement, SetupReport } from './types.ts';

const FEE = '1000000'; // 0.1 XLM max fee; testnet fees are tiny, this only avoids rejections under load
const INITIAL_SBX = '10000000';
const REFILL_BELOW = 1_000_000n * 10_000_000n;

export interface TestnetSettlementOptions {
  rpcUrl: string;
  passphrase: string;
  friendbotUrl: string;
  signing: Keypair;
  issuer: Keypair;
  distribution: Keypair;
  sbx: Asset;
  sbxContractId: string;
  store: Store;
  pollMs?: number;
  log?: (msg: string) => void;
  /** Web auth contract to use; checked on setup. */
  webAuthContractId?: string;
  /** Compiled web auth contract, deployed on setup when no usable contract is configured. */
  webAuthWasm?: Uint8Array;
}

/** Real settlement on Stellar testnet: SBX payments out, SAC transfer events in. */
export class TestnetSettlement implements Settlement {
  readonly mode = 'testnet' as const;
  readonly rpc: rpc.Server;
  private readonly o: TestnetSettlementOptions;
  private queue: Promise<unknown> = Promise.resolve();
  private seq = new Map<string, Account>();
  private timer?: NodeJS.Timeout;
  private stopped = false;

  constructor(o: TestnetSettlementOptions) {
    this.o = o;
    this.rpc = new rpc.Server(o.rpcUrl);
  }

  private log(msg: string) {
    this.o.log?.(msg);
  }

  /** Run tasks one at a time so sequence numbers never collide. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async exists(account: string): Promise<boolean> {
    try {
      await this.rpc.getAccount(account);
      return true;
    } catch {
      return false;
    }
  }

  private async fund(kp: Keypair, label: string, steps: string[]): Promise<void> {
    if (await this.exists(kp.publicKey())) return;
    await this.rpc.fundAddress(kp.publicKey(), this.o.friendbotUrl);
    steps.push(`funded ${label} ${kp.publicKey()} with Friendbot`);
  }

  private async account(kp: Keypair, reload = false): Promise<Account> {
    let a = this.seq.get(kp.publicKey());
    if (!a || reload) {
      a = await this.rpc.getAccount(kp.publicKey());
      this.seq.set(kp.publicKey(), a);
    }
    return a;
  }

  /**
   * Build, sign and submit a transaction from `src`, waiting for the result.
   * Sequence numbers are tracked locally because RPC can lag behind a just-applied transaction.
   */
  async submit(
    src: Keypair,
    build: (b: TransactionBuilder) => TransactionBuilder,
    opts: { soroban?: boolean } = {},
  ): Promise<{ hash: string; ledger: number; returnValue?: xdr.ScVal }> {
    for (let attempt = 1; attempt <= 4; attempt++) {
      const acc = await this.account(src, attempt > 1);
      let tx: Transaction = build(
        new TransactionBuilder(acc, { fee: FEE, networkPassphrase: this.o.passphrase }).setTimeout(
          120,
        ),
      ).build();
      if (opts.soroban) tx = await this.rpc.prepareTransaction(tx);
      tx.sign(src);
      const sent = await this.rpc.sendTransaction(tx);
      if (sent.status === 'ERROR') {
        const code = JSON.stringify(sent.errorResult?.toJson?.() ?? sent.errorResult ?? '');
        if (/bad_seq/.test(code) && attempt < 4) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        this.seq.delete(src.publicKey());
        throw new Error(`transaction rejected: ${code}`);
      }
      const res = await this.rpc.pollTransaction(sent.hash, {
        attempts: 40,
        sleepStrategy: () => 1000,
      });
      if (res.status !== 'SUCCESS') {
        this.seq.delete(src.publicKey());
        throw new Error(`transaction ${sent.hash} ${res.status}`);
      }
      return {
        hash: sent.hash,
        ledger: res.ledger,
        ...(res.returnValue ? { returnValue: res.returnValue } : {}),
      };
    }
    throw new Error('could not submit transaction');
  }

  private async sbxBalanceUnits(account: string): Promise<bigint | undefined> {
    try {
      const t = await this.rpc.getTrustline(account, this.o.sbx);
      return BigInt(t.balance.toString());
    } catch {
      return undefined;
    }
  }

  private async contractExists(contractId: string): Promise<boolean> {
    try {
      await this.rpc.getContractInstance(contractId);
      return true;
    } catch {
      return false;
    }
  }

  async setup(): Promise<SetupReport> {
    return this.serial(async () => {
      const steps: string[] = [];
      const { signing, issuer, distribution, sbx } = this.o;
      await this.fund(signing, 'signing key', steps);
      await this.fund(issuer, 'SBX issuer', steps);
      await this.fund(distribution, 'distribution account', steps);
      let balance = await this.sbxBalanceUnits(distribution.publicKey());
      if (balance === undefined) {
        await this.submit(distribution, (b) =>
          b.addOperation(Operation.changeTrust({ asset: sbx })),
        );
        steps.push('added the SBX trustline to the distribution account');
        balance = 0n;
      }
      if (balance < REFILL_BELOW) {
        await this.submit(issuer, (b) =>
          b.addOperation(
            Operation.payment({
              destination: distribution.publicKey(),
              asset: sbx,
              amount: INITIAL_SBX,
            }),
          ),
        );
        steps.push(`issued ${INITIAL_SBX} SBX to the distribution account`);
      }
      if (!(await this.contractExists(this.o.sbxContractId))) {
        await this.submit(
          issuer,
          (b) => b.addOperation(Operation.createStellarAssetContract({ asset: sbx })),
          { soroban: true },
        );
        steps.push(`deployed the SBX Stellar Asset Contract ${this.o.sbxContractId}`);
      }
      const webAuthContractId = await this.ensureWebAuth(steps);
      if (steps.length === 0)
        steps.push('testnet accounts, SBX and its contracts were already set up');
      return { steps, ...(webAuthContractId ? { webAuthContractId } : {}) };
    });
  }

  /**
   * Use the configured web auth contract if it exists on testnet; otherwise reuse the one this
   * sandbox deployed earlier, or deploy one from the bundled Wasm (admin: the signing key).
   * Testnet is reset from time to time, so existence is checked on every start.
   */
  private async ensureWebAuth(steps: string[]): Promise<string | undefined> {
    const candidates = [
      this.o.webAuthContractId,
      (await this.o.store.get<{ id: string }>('kv', 'web_auth_contract'))?.id,
    ].filter((x): x is string => Boolean(x));
    for (const id of candidates) {
      if (await this.contractExists(id)) {
        await this.submit(
          this.o.signing,
          (b) =>
            b.addOperation(
              Operation.invokeContractFunction({ contract: id, function: 'extend_ttl', args: [] }),
            ),
          { soroban: true },
        ).catch(() => undefined);
        return id;
      }
      steps.push(`web auth contract ${id} is not on testnet (testnet may have been reset)`);
    }
    if (!this.o.webAuthWasm) {
      steps.push('SEP-45 disabled: no web auth contract Wasm was found to deploy');
      return undefined;
    }
    const wasm = this.o.webAuthWasm;
    await this.submit(
      this.o.signing,
      (b) => b.addOperation(Operation.uploadContractWasm({ wasm })),
      { soroban: true },
    );
    const wasmHash = hash(Buffer.from(wasm));
    const signer = new Address(this.o.signing.publicKey());
    const deployed = await this.submit(
      this.o.signing,
      (b) =>
        b.addOperation(
          Operation.createCustomContract({
            address: signer,
            wasmHash,
            salt: randomBytes(32),
            constructorArgs: [signer.toScVal()],
          }),
        ),
      { soroban: true },
    );
    const id = deployed.returnValue
      ? Address.fromScVal(deployed.returnValue).toString()
      : undefined;
    if (!id) throw new Error('web auth contract deployment returned no address');
    await this.o.store.put('kv', 'web_auth_contract', 'system', {
      id,
      tx: deployed.hash,
      wasmHash: Buffer.from(wasmHash).toString('hex'),
    });
    steps.push(`deployed the SEP-45 web auth contract ${id} (transaction ${deployed.hash})`);
    return id;
  }

  async send(input: SendInput): Promise<SentPayment> {
    return this.serial(async () => {
      const { distribution, sbx } = this.o;
      const amount = unitsToAmount(input.amountUnits);
      if (StrKey.isValidContract(input.to)) {
        if (input.memo) throw new Error('a contract account cannot receive a memo');
        const op = Operation.invokeContractFunction({
          contract: this.o.sbxContractId,
          function: 'transfer',
          args: [
            new Address(distribution.publicKey()).toScVal(),
            new Address(input.to).toScVal(),
            nativeToScVal(input.amountUnits, { type: 'i128' }),
          ],
        });
        const r = await this.submit(distribution, (b) => b.addOperation(op), { soroban: true });
        return { hash: r.hash, simulated: false };
      }
      const r = await this.submit(distribution, (b) => {
        b.addOperation(Operation.payment({ destination: input.to, asset: sbx, amount }));
        if (input.memo) b.addMemo(toMemo(input.memo, input.memoType ?? 'text'));
        return b;
      });
      return { hash: r.hash, simulated: false };
    });
  }

  async createAccount(account: string): Promise<SentPayment> {
    return this.serial(async () => {
      const r = await this.submit(this.o.distribution, (b) =>
        b.addOperation(Operation.createAccount({ destination: account, startingBalance: '2.01' })),
      );
      return { hash: r.hash, simulated: false };
    });
  }

  watch(onPayment: (p: IncomingPayment) => Promise<void>): void {
    this.stopped = false;
    const tick = async () => {
      if (this.stopped) return;
      try {
        await this.pollOnce(onPayment);
      } catch (e) {
        this.log(`payment watcher: ${(e as Error).message}`);
      }
      if (!this.stopped) this.timer = setTimeout(tick, this.o.pollMs ?? 4000);
    };
    void tick();
  }

  /** Read new SBX transfer events into the distribution account since the stored cursor. */
  async pollOnce(onPayment: (p: IncomingPayment) => Promise<void>): Promise<number> {
    const health = await this.rpc.getHealth();
    const latest = (await this.rpc.getLatestLedger()).sequence;
    const cursorDoc = await this.o.store.get<{ ledger: number }>('kv', 'settlement_cursor');
    let start = cursorDoc ? cursorDoc.ledger + 1 : latest - 5;
    // RPC keeps events only for its retention window; never ask for older ledgers.
    if (start < health.oldestLedger) start = health.oldestLedger;
    if (start > latest) return 0;
    const dist = new Address(this.o.distribution.publicKey()).toScVal().toXdr('base64');
    const transfer = xdr.ScVal.scvSymbol('transfer').toXdr('base64');
    let count = 0;
    let cursor: string | undefined;
    let maxLedger = start - 1;
    for (let page = 0; page < 20; page++) {
      const res = await this.rpc.getEvents({
        ...(cursor ? { cursor } : { startLedger: start }),
        filters: [
          {
            type: 'contract',
            contractIds: [this.o.sbxContractId],
            topics: [[transfer, '*', dist, '*']],
          },
        ],
        limit: 100,
      } as rpc.Api.GetEventsRequest);
      for (const ev of res.events) {
        maxLedger = Math.max(maxLedger, ev.ledger);
        const p = parseTransferEvent(ev);
        if (!p) continue;
        const fresh = await this.o.store.insertOnce('payments_seen', p.id, 'system', {
          at: Date.now(),
        });
        if (!fresh) continue;
        count++;
        await onPayment(p);
      }
      if (res.events.length < 100) break;
      cursor = res.cursor;
    }
    await this.o.store.put('kv', 'settlement_cursor', 'system', {
      ledger: Math.max(maxLedger, latest),
    });
    return count;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.queue.catch(() => undefined);
  }
}

export function unitsToAmount(units: bigint): string {
  const s = units.toString().padStart(8, '0');
  return `${s.slice(0, -7)}.${s.slice(-7)}`;
}

function toMemo(value: string, type: 'id' | 'text' | 'hash'): Memo {
  if (type === 'id') return Memo.id(value);
  if (type === 'hash') return Memo.hash(Buffer.from(value, 'base64').toString('hex'));
  return Memo.text(value);
}

/**
 * Parse a SAC "transfer" event (CAP-67). Topics: ["transfer", from, to, asset]. The value is
 * either the i128 amount, or a map {amount, to_muxed_id} when the payment went to a muxed
 * address or carried a memo.
 */
export function parseTransferEvent(ev: rpc.Api.EventResponse): IncomingPayment | undefined {
  const [, fromV, toV] = ev.topic;
  if (!fromV || !toV) return undefined;
  const from = Address.fromScVal(fromV).toString();
  const to = Address.fromScVal(toV).toString();
  let amountUnits: bigint;
  let muxedId: string | undefined;
  let memoType: IncomingPayment['memoType'];
  if (ev.value.type === 'scvMap') {
    const entries = ev.value.value ?? [];
    let amt: bigint | undefined;
    for (const e of entries) {
      const key = scValToNative(e.key) as string;
      if (key === 'amount') amt = BigInt(scValToNative(e.val) as bigint);
      if (key === 'to_muxed_id') {
        const v = e.val;
        if (v.type === 'scvU64') memoType = 'id';
        else if (v.type === 'scvString') memoType = 'text';
        else if (v.type === 'scvBytes') memoType = 'hash';
        const native = scValToNative(v) as unknown;
        muxedId =
          native instanceof Uint8Array ? Buffer.from(native).toString('base64') : String(native);
      }
    }
    if (amt === undefined) return undefined;
    amountUnits = amt;
  } else {
    amountUnits = BigInt(scValToNative(ev.value) as bigint);
  }
  return {
    id: ev.id,
    hash: ev.txHash,
    ledger: ev.ledger,
    at: Date.parse(ev.ledgerClosedAt) || Date.now(),
    from,
    to,
    amountUnits,
    ...(muxedId !== undefined ? { muxedId, memo: muxedId, memoType } : {}),
  };
}
