import { Asset, Horizon, rpc } from '@stellar/stellar-sdk';
import { assertRpcIsTestnet } from '../network-guard.ts';
import type { AccountInfo, Chain } from './types.ts';

export class TestnetChain implements Chain {
  readonly mode = 'testnet' as const;
  readonly horizon: Horizon.Server;
  readonly rpc: rpc.Server;
  readonly passphrase: string;
  readonly sbx: Asset;

  constructor(opts: { horizonUrl: string; rpcUrl: string; passphrase: string; sbx: Asset }) {
    this.horizon = new Horizon.Server(opts.horizonUrl);
    this.rpc = new rpc.Server(opts.rpcUrl);
    this.passphrase = opts.passphrase;
    this.sbx = opts.sbx;
  }

  /** Refuse to run if the RPC server is not testnet. */
  async verifyNetwork(): Promise<void> {
    await assertRpcIsTestnet(() => this.rpc.getNetwork());
  }

  async getAccount(account: string): Promise<AccountInfo> {
    try {
      const a = await this.horizon.loadAccount(account);
      const trustsSbx = a.balances.some(
        (b) =>
          'asset_code' in b &&
          b.asset_code === this.sbx.getCode() &&
          'asset_issuer' in b &&
          b.asset_issuer === this.sbx.getIssuer(),
      );
      const native = a.balances.find((b) => b.asset_type === 'native');
      return {
        exists: true,
        thresholds: a.thresholds,
        signers: a.signers.map((s) => ({ key: s.key, weight: s.weight, type: s.type })),
        trustsSbx,
        ...(native ? { xlmBalance: native.balance } : {}),
      };
    } catch (e) {
      if (
        (e as { response?: { status?: number } }).response?.status === 404 ||
        (e as Error).name === 'NotFoundError'
      ) {
        return { exists: false };
      }
      throw e;
    }
  }

  async latestLedger(): Promise<number> {
    return (await this.rpc.getLatestLedger()).sequence;
  }
}
