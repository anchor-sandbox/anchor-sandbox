'use client';
// Browser-only wallet helpers. Stellar Wallets Kit is loaded on demand so the pages render
// (and export statically) without touching browser APIs at build time.
import {
  Asset,
  BASE_FEE,
  Horizon,
  Operation,
  StrKey,
  TransactionBuilder,
  WebAuth,
} from '@stellar/stellar-sdk';
import { api, type Info, type SessionView } from './api';

const TESTNET = 'Test SDF Network ; September 2015';

type Kit = typeof import('@creit.tech/stellar-wallets-kit/sdk').StellarWalletsKit;
let kitPromise: Promise<Kit> | undefined;

async function kit(): Promise<Kit> {
  kitPromise ??= (async () => {
    const [{ StellarWalletsKit }, { defaultModules }, { Networks }] = await Promise.all([
      import('@creit.tech/stellar-wallets-kit/sdk'),
      import('@creit.tech/stellar-wallets-kit/modules/utils'),
      import('@creit.tech/stellar-wallets-kit/types'),
    ]);
    StellarWalletsKit.init({ modules: defaultModules(), network: Networks.TESTNET });
    return StellarWalletsKit;
  })();
  return kitPromise;
}

/** Open the wallet picker and return the chosen G... address. */
export async function connectWallet(): Promise<string> {
  const k = await kit();
  const { address } = await k.authModal();
  if (!StrKey.isValidEd25519PublicKey(address))
    throw new Error(`the wallet returned an invalid address: ${address}`);
  const { networkPassphrase } = await k.getNetwork().catch(() => ({ networkPassphrase: TESTNET }));
  if (networkPassphrase && networkPassphrase !== TESTNET)
    throw new Error(
      'Your wallet is set to another network. Switch it to Stellar testnet; this sandbox never uses real money.',
    );
  return address;
}

export async function disconnectWallet(): Promise<void> {
  if (kitPromise) await (await kit()).disconnect();
}

/**
 * Log in with SEP-10 the way a careful wallet does: check the challenge first, then ask the
 * wallet to sign it, then attach the account to this browser's sandbox session.
 */
export async function loginAndClaim(info: Info, address: string): Promise<SessionView> {
  const challenge = await api<{ transaction: string; network_passphrase: string }>(
    `/auth?account=${encodeURIComponent(address)}`,
  );
  if (challenge.network_passphrase !== TESTNET)
    throw new Error('the challenge is not for testnet; refusing to sign it');
  try {
    WebAuth.readChallengeTx(
      challenge.transaction,
      info.signing_key,
      TESTNET,
      info.home_domain,
      info.home_domain,
    );
  } catch (e) {
    throw new Error(
      `The sandbox served a challenge that fails validation (${(e as Error).message}). ` +
        'That is expected while a probe scenario such as auth_probes is selected: pick successful_deposit, then connect.',
    );
  }
  const k = await kit();
  const { signedTxXdr } = await k.signTransaction(challenge.transaction, {
    networkPassphrase: TESTNET,
    address,
  });
  const { token } = await api<{ token: string }>('/auth', {
    method: 'POST',
    body: { transaction: signedTxXdr },
  });
  return api<SessionView>('/control/session/accounts', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
  });
}

export type TrustState =
  | { state: 'missing_account' }
  | { state: 'no_trustline' }
  | { state: 'ok'; balance: string; limit: string };

/** Read the account from Horizon and look for the SBX trustline. */
export async function trustlineState(info: Info, address: string): Promise<TrustState> {
  const server = new Horizon.Server(info.horizon_url);
  try {
    const acct = await server.loadAccount(address);
    const line = acct.balances.find(
      (b) =>
        'asset_code' in b &&
        b.asset_code === info.asset.code &&
        'asset_issuer' in b &&
        b.asset_issuer === info.asset.issuer,
    );
    if (!line) return { state: 'no_trustline' };
    return { state: 'ok', balance: line.balance, limit: 'limit' in line ? line.limit : '' };
  } catch (e) {
    if ((e as { response?: { status?: number } }).response?.status === 404)
      return { state: 'missing_account' };
    throw e;
  }
}

/** Create the account with Friendbot (testnet XLM only). */
export async function fundWithFriendbot(address: string): Promise<void> {
  const res = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(address)}`);
  if (!res.ok) throw new Error(`Friendbot answered ${res.status}`);
}

/** Build a change_trust for SBX, have the wallet sign it, submit it to Horizon. Returns the hash. */
export async function addTrustline(info: Info, address: string): Promise<string> {
  const server = new Horizon.Server(info.horizon_url);
  const acct = await server.loadAccount(address);
  const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: TESTNET })
    .addOperation(Operation.changeTrust({ asset: new Asset(info.asset.code, info.asset.issuer) }))
    .setTimeout(180)
    .build();
  const k = await kit();
  const { signedTxXdr } = await k.signTransaction(tx.toXDR(), {
    networkPassphrase: TESTNET,
    address,
  });
  const res = await server.submitTransaction(TransactionBuilder.fromXDR(signedTxXdr, TESTNET));
  return res.hash;
}
