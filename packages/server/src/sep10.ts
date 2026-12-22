import { randomBytes } from 'node:crypto';
import type { ChallengeVariant } from '@anchor-sandbox/engine';
import {
  Account,
  BASE_FEE,
  Keypair,
  Memo,
  Networks,
  Operation,
  StrKey,
  Transaction,
  TransactionBuilder,
  WebAuth,
  extractBaseAddress,
} from '@stellar/stellar-sdk';
import type { AccountInfo } from './chain/types.ts';

/** Challenge lifetime: SEP-10 recommends 15 minutes. */
export const CHALLENGE_TIMEOUT_SECONDS = 900;

export interface BuildChallengeInput {
  server: Keypair;
  account: string;
  homeDomain: string;
  webAuthDomain: string;
  passphrase: string;
  memo?: string;
  clientDomain?: string;
  clientSigningKey?: string;
  variant: ChallengeVariant;
}

export interface BuiltChallenge {
  xdr: string;
  /** Hex transaction hash under the passphrase the challenge was built for (signatures excluded). */
  id: string;
  /** Passphrase announced in the response and used for the server signature. */
  networkPassphrase: string;
}

export function txHashHex(tx: Transaction): string {
  return Buffer.from(tx.hash()).toString('hex');
}

/**
 * Build a SEP-10 challenge. "valid" uses the SDK's buildChallengeTx; every probe variant
 * mirrors it exactly except for the one property under test.
 */
export function buildChallenge(input: BuildChallengeInput): BuiltChallenge {
  const {
    server,
    account,
    homeDomain,
    webAuthDomain,
    memo,
    clientDomain,
    clientSigningKey,
    variant,
  } = input;
  if (variant === 'valid' || variant === 'wrong_network') {
    const passphrase = variant === 'wrong_network' ? Networks.PUBLIC : input.passphrase;
    const xdr = WebAuth.buildChallengeTx(
      server,
      account,
      homeDomain,
      CHALLENGE_TIMEOUT_SECONDS,
      passphrase,
      webAuthDomain,
      memo ?? null,
      clientDomain ?? null,
      clientSigningKey ?? null,
    );
    return {
      xdr,
      id: txHashHex(TransactionBuilder.fromXDR(xdr, passphrase) as Transaction),
      networkPassphrase: passphrase,
    };
  }
  if (variant === 'wrong_contract') throw new Error('wrong_contract is a SEP-45 probe');

  const passphrase = input.passphrase;
  // Sequence "-1" gives a transaction sequence of 0; the probe uses a real-looking non-zero one.
  const source = new Account(
    server.publicKey(),
    variant === 'nonzero_sequence' ? '4815162341' : '-1',
  );
  const now = Math.floor(Date.now() / 1000);
  const authKey = variant === 'wrong_home_domain' ? `evil-${homeDomain}`.slice(0, 59) : homeDomain;
  const builder = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: passphrase,
    timebounds: { minTime: now, maxTime: now + CHALLENGE_TIMEOUT_SECONDS },
  })
    .addOperation(
      Operation.manageData({
        name: `${authKey} auth`,
        value: randomBytes(48).toString('base64'),
        source: account,
      }),
    )
    .addOperation(
      Operation.manageData({
        name: 'web_auth_domain',
        value: webAuthDomain,
        source: server.publicKey(),
      }),
    );
  if (clientDomain && clientSigningKey) {
    builder.addOperation(
      Operation.manageData({
        name: 'client_domain',
        value: clientDomain,
        source: clientSigningKey,
      }),
    );
  }
  if (memo) builder.addMemo(Memo.id(memo));
  const tx = builder.build();
  tx.sign(variant === 'bad_signature' ? Keypair.random() : server);
  return { xdr: tx.toEnvelope().toXdr('base64'), id: txHashHex(tx), networkPassphrase: passphrase };
}

/** Candidate ids for a submitted challenge: its hash under testnet and under the public network. */
export function submittedChallengeIds(xdr: string, passphrase: string): string[] {
  const ids: string[] = [];
  for (const p of [passphrase, Networks.PUBLIC]) {
    try {
      const tx = TransactionBuilder.fromXDR(xdr, p);
      if (tx instanceof Transaction) ids.push(txHashHex(tx));
    } catch {
      // not decodable under this passphrase
    }
  }
  return [...new Set(ids)];
}

export function validateChallengeRequest(
  q: {
    account?: string;
    memo?: string;
    home_domain?: string;
  },
  homeDomain: string,
): string | undefined {
  const { account, memo } = q;
  if (!account) return 'account is required';
  if (StrKey.isValidContract(account))
    return 'contract accounts (C...) use SEP-45: see WEB_AUTH_FOR_CONTRACTS_ENDPOINT';
  const muxed = StrKey.isValidMed25519PublicKey(account);
  if (!StrKey.isValidEd25519PublicKey(account) && !muxed)
    return 'account must be a valid G... or M... address';
  if (memo !== undefined && memo !== '') {
    if (muxed) return 'memo cannot be used with a muxed (M...) account';
    if (!/^\d{1,20}$/.test(memo) || BigInt(memo) > 18446744073709551615n)
      return 'memo must be an unsigned 64-bit integer (memo type id)';
  }
  if (q.home_domain && q.home_domain !== homeDomain)
    return `this server issues challenges for home domain ${homeDomain}, not ${q.home_domain}`;
  return undefined;
}

export interface VerifiedChallenge {
  account: string;
  memo?: string;
  clientDomain?: string;
  signers: string[];
}

/**
 * Verify a signed challenge per SEP-10 "Token": read the challenge, then check signatures
 * against the account's signers and medium threshold if it exists, or its master key if not.
 */
export function verifySignedChallenge(input: {
  xdr: string;
  serverAccount: string;
  passphrase: string;
  homeDomain: string;
  webAuthDomain: string;
  accountInfo: AccountInfo;
}): VerifiedChallenge {
  const { xdr, serverAccount, passphrase, homeDomain, webAuthDomain, accountInfo } = input;
  const read = WebAuth.readChallengeTx(xdr, serverAccount, passphrase, homeDomain, webAuthDomain);
  const tx = read.tx;
  const clientDomainOp = tx.operations.find(
    (o) => o.type === 'manageData' && o.name === 'client_domain',
  );
  const clientDomain =
    clientDomainOp && clientDomainOp.type === 'manageData' && clientDomainOp.value
      ? Buffer.from(clientDomainOp.value).toString('utf8')
      : undefined;
  const base = extractBaseAddress(read.clientAccountID);
  let signers: string[];
  if (accountInfo.exists && accountInfo.signers && accountInfo.thresholds) {
    signers = WebAuth.verifyChallengeTxThreshold(
      xdr,
      serverAccount,
      passphrase,
      accountInfo.thresholds.med_threshold,
      accountInfo.signers.map((s) => ({ key: s.key, weight: s.weight, type: s.type })) as never,
      homeDomain,
      webAuthDomain,
    );
  } else {
    signers = WebAuth.verifyChallengeTxSigners(
      xdr,
      serverAccount,
      passphrase,
      [base],
      homeDomain,
      webAuthDomain,
    );
    if (!signers.includes(base))
      throw new Error(
        'the challenge must be signed by the master key of an account that does not exist yet',
      );
  }
  return {
    account: read.clientAccountID,
    ...(read.memo ? { memo: read.memo } : {}),
    ...(clientDomain ? { clientDomain } : {}),
    signers,
  };
}
