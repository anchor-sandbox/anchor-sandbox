import {
  Address,
  BASE_FEE,
  Keypair,
  Operation,
  TransactionBuilder,
  hash,
  nativeToScVal,
  rpc,
  xdr,
  type Transaction,
} from '@stellar/stellar-sdk';
import { randomBytes } from 'node:crypto';
import type { PaymentRequest, PaymentSender } from './payments.ts';
import { signContractEntries } from './sep45.ts';

/**
 * A test-account contract instance (C...) on testnet, controlled by one ed25519 key.
 * A classic fee payer submits its transactions; the contract authorizes through __check_auth.
 */
export class TestnetContractAccount implements PaymentSender {
  readonly server: rpc.Server;
  readonly owner: Keypair;
  readonly feePayer: Keypair;
  readonly passphrase: string;
  readonly sbxContractId: string;
  address?: string;

  constructor(opts: {
    rpcUrl: string;
    owner: Keypair;
    feePayer: Keypair;
    passphrase: string;
    sbxContractId: string;
    address?: string;
  }) {
    this.server = new rpc.Server(opts.rpcUrl, { allowHttp: opts.rpcUrl.startsWith('http://') });
    this.owner = opts.owner;
    this.feePayer = opts.feePayer;
    this.passphrase = opts.passphrase;
    this.sbxContractId = opts.sbxContractId;
    if (opts.address) this.address = opts.address;
  }

  async latestLedger(): Promise<number> {
    return (await this.server.getLatestLedger()).sequence;
  }

  private async submit(
    build: (b: TransactionBuilder) => TransactionBuilder,
  ): Promise<rpc.Api.GetSuccessfulTransactionResponse & { hash: string }> {
    let last: unknown;
    for (let attempt = 0; attempt < 5; attempt++) {
      const account = await this.server.getAccount(this.feePayer.publicKey());
      let tx: Transaction = build(
        new TransactionBuilder(account, {
          fee: (Number(BASE_FEE) * 100).toString(),
          networkPassphrase: this.passphrase,
        }),
      )
        .setTimeout(60)
        .build();
      tx = await this.server.prepareTransaction(tx);
      tx.sign(this.feePayer);
      const sent = await this.server.sendTransaction(tx);
      if (sent.status === 'ERROR') {
        last = new Error(`transaction refused: ${sent.errorResult?.toXdr('base64') ?? ''}`);
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      const done = await this.server.pollTransaction(sent.hash, { attempts: 40 });
      if (done.status !== 'SUCCESS') throw new Error(`transaction ${sent.hash} ${done.status}`);
      return { ...done, hash: sent.hash };
    }
    throw last instanceof Error ? last : new Error('could not submit');
  }

  async fundFeePayer(): Promise<void> {
    try {
      await this.server.getAccount(this.feePayer.publicKey());
    } catch {
      await this.server.fundAddress(this.feePayer.publicKey());
    }
  }

  /** Upload the test-account Wasm (if needed) and deploy an instance owned by `owner`. */
  async deploy(wasm: Uint8Array): Promise<{ address: string; hash: string }> {
    await this.fundFeePayer();
    const wasmHash = hash(Buffer.from(wasm));
    try {
      await this.server.getContractWasmByHash(Buffer.from(wasmHash));
    } catch {
      await this.submit((b) => b.addOperation(Operation.uploadContractWasm({ wasm })));
    }
    const deployer = new Address(this.feePayer.publicKey());
    const r = await this.submit((b) =>
      b.addOperation(
        Operation.createCustomContract({
          address: deployer,
          wasmHash,
          salt: randomBytes(32),
          constructorArgs: [xdr.ScVal.scvBytes(this.owner.rawPublicKey())],
        }),
      ),
    );
    if (!r.returnValue) throw new Error('deployment returned no address');
    this.address = Address.fromScVal(r.returnValue).toString();
    return { address: this.address, hash: r.hash };
  }

  /** Send SBX from the contract account with the SAC transfer function (to G..., M... or C...). */
  async pay(p: PaymentRequest): Promise<string> {
    if (!this.address) throw new Error('deploy the contract account first');
    if (p.memo)
      throw new Error('a contract account cannot attach a memo; pay a muxed address instead');
    const units = toUnits(p.amount);
    const call = (auth?: xdr.SorobanAuthorizationEntry[]) =>
      Operation.invokeContractFunction({
        contract: this.sbxContractId,
        function: 'transfer',
        args: [
          new Address(this.address!).toScVal(),
          new Address(p.to).toScVal(),
          nativeToScVal(units, { type: 'i128' }),
        ],
        ...(auth ? { auth } : {}),
      });
    const account = await this.server.getAccount(this.feePayer.publicKey());
    const draft = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: this.passphrase,
    })
      .addOperation(call())
      .setTimeout(60)
      .build();
    const sim = await this.server.simulateTransaction(draft);
    if (rpc.Api.isSimulationError(sim)) throw new Error(`transfer simulation failed: ${sim.error}`);
    const latest = await this.latestLedger();
    const signed = await signContractEntries(
      sim.result?.auth ?? [],
      this.address,
      this.owner,
      latest + 20,
      this.passphrase,
    );
    const r = await this.submit((b) => b.addOperation(call(signed)));
    return r.hash;
  }
}

function toUnits(amount: string): bigint {
  const [i = '0', f = ''] = amount.split('.');
  if (f.length > 7) throw new Error('at most 7 decimals');
  return BigInt(i) * 10_000_000n + BigInt(f.padEnd(7, '0') || '0');
}
