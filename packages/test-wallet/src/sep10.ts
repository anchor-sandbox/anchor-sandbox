import {
  Keypair,
  StrKey,
  Transaction,
  TransactionBuilder,
  extractBaseAddress,
} from '@stellar/stellar-sdk';
import type { Mistake } from './mistakes.ts';

export class ChallengeRefused extends Error {
  readonly check: string;
  constructor(check: string, message: string) {
    super(message);
    this.name = 'ChallengeRefused';
    this.check = check;
  }
}

export interface Sep10CheckInput {
  xdr: string;
  /** network_passphrase from the challenge response, if the server sent one. */
  serverPassphrase?: string;
  walletPassphrase: string;
  serverSigningKey: string;
  account: string;
  homeDomain: string;
  webAuthDomain: string;
  memo?: string;
  mistakes: ReadonlySet<Mistake>;
}

/**
 * Validate a SEP-10 challenge the way SEP-10 "Challenge" asks a client to. Each check is
 * separate so that a single mistake can switch exactly one of them off.
 * Returns the parsed transaction and the passphrase to sign with.
 */
export function checkSep10Challenge(i: Sep10CheckInput): { tx: Transaction; passphrase: string } {
  let passphrase = i.walletPassphrase;
  if (i.serverPassphrase && i.serverPassphrase !== i.walletPassphrase) {
    if (i.mistakes.has('trust_server_network')) passphrase = i.serverPassphrase;
    else
      throw new ChallengeRefused(
        'network',
        `challenge is for "${i.serverPassphrase}", this wallet is on "${i.walletPassphrase}"`,
      );
  }
  let parsed;
  try {
    parsed = TransactionBuilder.fromXDR(i.xdr, passphrase);
  } catch (e) {
    throw new ChallengeRefused('decode', `challenge is not a transaction: ${(e as Error).message}`);
  }
  if (!(parsed instanceof Transaction))
    throw new ChallengeRefused('decode', 'challenge must not be a fee bump');
  const tx = parsed;

  if (!i.mistakes.has('skip_sequence_check') && tx.sequence !== '0') {
    throw new ChallengeRefused(
      'sequence',
      `challenge sequence number is ${tx.sequence}, must be 0`,
    );
  }
  if (tx.source !== i.serverSigningKey)
    throw new ChallengeRefused(
      'source',
      'challenge source is not the SIGNING_KEY from stellar.toml',
    );
  const tb = tx.timeBounds;
  const now = Math.floor(Date.now() / 1000);
  if (!tb || Number(tb.minTime) > now + 60 || Number(tb.maxTime) < now)
    throw new ChallengeRefused('timebounds', 'challenge has expired or has no time bounds');

  const [first, ...rest] = tx.operations;
  if (!first || first.type !== 'manageData')
    throw new ChallengeRefused('operation', 'first operation must be Manage Data');
  if (first.source !== i.account)
    throw new ChallengeRefused('account', 'first operation source is not this wallet account');
  if (!i.mistakes.has('skip_home_domain_check') && first.name !== `${i.homeDomain} auth`) {
    throw new ChallengeRefused(
      'home_domain',
      `challenge is for "${first.name}", expected "${i.homeDomain} auth"`,
    );
  }
  if (!first.value || first.value.length !== 64)
    throw new ChallengeRefused('nonce', 'challenge nonce must be 64 bytes');
  for (const op of rest) {
    if (op.type !== 'manageData')
      throw new ChallengeRefused('operation', 'all operations must be Manage Data');
    if (op.name === 'client_domain') continue;
    if (op.source !== i.serverSigningKey)
      throw new ChallengeRefused('operation', 'extra operations must have the server as source');
    if (
      op.name === 'web_auth_domain' &&
      op.value &&
      Buffer.from(op.value).toString() !== i.webAuthDomain
    ) {
      throw new ChallengeRefused(
        'web_auth_domain',
        'web_auth_domain does not match WEB_AUTH_ENDPOINT',
      );
    }
  }
  if (i.memo && (tx.memo.type !== 'id' || String(tx.memo.value) !== i.memo))
    throw new ChallengeRefused('memo', 'memo does not match');

  if (!i.mistakes.has('skip_signature_check')) {
    const kp = Keypair.fromPublicKey(i.serverSigningKey);
    const hash = tx.hash();
    const ok = tx.signatures.some(
      (s) =>
        Buffer.from(s.hint.toBytes()).equals(Buffer.from(kp.signatureHint())) &&
        kp.verify(hash, s.signature.toBytes()),
    );
    if (!ok)
      throw new ChallengeRefused(
        'signature',
        'challenge is not signed by the SIGNING_KEY from stellar.toml',
      );
  }
  return { tx, passphrase };
}

export function isClassicAccount(address: string): boolean {
  return StrKey.isValidEd25519PublicKey(address) || StrKey.isValidMed25519PublicKey(address);
}

export function base(address: string): string {
  return extractBaseAddress(address);
}
