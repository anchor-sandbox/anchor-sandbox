/**
 * Client side of SEP-45 v0.1.1: decode a challenge, run the checks the spec lists for the
 * client (each switchable by one mistake), and sign the client entry.
 */
import {
  Address,
  Keypair,
  StrKey,
  authorizeEntry,
  buildAuthorizationEntryPreimage,
  hash,
  xdr,
} from '@stellar/stellar-sdk';
import type { Mistake } from './mistakes.ts';
import { ChallengeRefused } from './sep10.ts';

export function decodeEntries(b64: string): xdr.SorobanAuthorizationEntry[] {
  return xdr.decodeArray(xdr.SorobanAuthorizationEntry, b64, 'base64');
}

export function encodeEntries(entries: xdr.SorobanAuthorizationEntry[]): string {
  return xdr.encodeArray(xdr.SorobanAuthorizationEntry, entries, 'base64');
}

function addressCreds(e: xdr.SorobanAuthorizationEntry): xdr.SorobanAddressCredentials | undefined {
  const c = e.credentials;
  return c.type === 'sorobanCredentialsAddress' || c.type === 'sorobanCredentialsAddressV2'
    ? (c.value as xdr.SorobanAddressCredentials)
    : undefined;
}

export function entryAddress(e: xdr.SorobanAuthorizationEntry): string | undefined {
  const c = addressCreds(e);
  return c ? Address.fromScAddress(c.address).toString() : undefined;
}

/** Symbols, strings and function names arrive as strings or XdrString objects. */
function str(v: unknown): string {
  return String(v);
}

function argsOf(e: xdr.SorobanAuthorizationEntry): {
  contract: string;
  fn: string;
  args: Record<string, string>;
  argsXdr: string;
} {
  const f = e.rootInvocation.function;
  if (f.type !== 'sorobanAuthorizedFunctionTypeContractFn')
    throw new ChallengeRefused('function', 'entry is not a contract call');
  const c = f.value as xdr.InvokeContractArgs;
  const a = c.args[0];
  if (c.args.length !== 1 || !a || a.type !== 'scvMap' || !a.value)
    throw new ChallengeRefused('args', 'web_auth_verify must take one map argument');
  const args: Record<string, string> = {};
  for (const m of a.value) args[str(m.key.value)] = str(m.val.value);
  return {
    contract: Address.fromScAddress(c.contractAddress).toString(),
    fn: str(c.functionName),
    args,
    argsXdr: a.toXdr('base64'),
  };
}

/** Raw bytes of an scvBytes value (an ScBytes wrapper, or bytes directly). */
export function bytesOf(v: unknown): Uint8Array {
  if (v instanceof Uint8Array) return v;
  const inner = (v as { value?: unknown } | null)?.value;
  if (inner instanceof Uint8Array) return inner;
  throw new TypeError('expected bytes');
}

/** Verify a classic account's signature value (vec[{public_key, signature}]) on an entry. */
export function verifyAccountEntry(
  e: xdr.SorobanAuthorizationEntry,
  publicKey: string,
  passphrase: string,
): boolean {
  const c = addressCreds(e);
  if (!c || c.signature.type !== 'scvVec' || !c.signature.value?.length) return false;
  const preimage = buildAuthorizationEntryPreimage(e, c.signatureExpirationLedger, passphrase);
  const payload = hash(Buffer.from(preimage.toXdr('raw')));
  const kp = Keypair.fromPublicKey(publicKey);
  for (const sig of c.signature.value) {
    if (sig.type !== 'scvMap' || !sig.value) continue;
    const m = Object.fromEntries(
      sig.value.map((x) => [
        str(x.key.value),
        x.val.type === 'scvBytes' ? bytesOf(x.val.value) : undefined,
      ]),
    );
    if (
      m.public_key &&
      m.signature &&
      StrKey.encodeEd25519PublicKey(Buffer.from(m.public_key)) === publicKey &&
      kp.verify(payload, Buffer.from(m.signature))
    )
      return true;
  }
  return false;
}

export interface Sep45CheckInput {
  entries: xdr.SorobanAuthorizationEntry[];
  serverPassphrase?: string;
  walletPassphrase: string;
  contractId: string;
  serverSigningKey: string;
  account: string;
  homeDomain: string;
  webAuthDomain: string;
  mistakes: ReadonlySet<Mistake>;
}

/** Returns the passphrase to sign with. Throws ChallengeRefused naming the failed check. */
export function checkSep45Challenge(i: Sep45CheckInput): { passphrase: string } {
  let passphrase = i.walletPassphrase;
  if (i.serverPassphrase && i.serverPassphrase !== i.walletPassphrase) {
    if (i.mistakes.has('trust_server_network_sep45')) passphrase = i.serverPassphrase;
    else
      throw new ChallengeRefused(
        'network',
        `challenge is for "${i.serverPassphrase}", this wallet is on "${i.walletPassphrase}"`,
      );
  }
  if (i.entries.length < 2)
    throw new ChallengeRefused('entries', 'a challenge has at least a server and a client entry');
  const first = argsOf(i.entries[0]!);
  for (const e of i.entries) {
    if (e.rootInvocation.subInvocations.length !== 0)
      throw new ChallengeRefused('sub_invocations', 'an entry has sub-invocations');
    const a = argsOf(e);
    if (!i.mistakes.has('skip_contract_check') && a.contract !== i.contractId) {
      throw new ChallengeRefused(
        'contract',
        `entry calls ${a.contract}, not WEB_AUTH_CONTRACT_ID ${i.contractId}`,
      );
    }
    if (a.fn !== 'web_auth_verify') throw new ChallengeRefused('function', `entry calls ${a.fn}`);
    if (a.argsXdr !== first.argsXdr)
      throw new ChallengeRefused('args', 'arguments differ between entries');
  }
  const args = first.args;
  if (args.account !== i.account)
    throw new ChallengeRefused('account', 'account argument is not this wallet');
  if (args.home_domain !== i.homeDomain)
    throw new ChallengeRefused('home_domain', `home_domain is ${args.home_domain}`);
  if (args.web_auth_domain !== i.webAuthDomain)
    throw new ChallengeRefused('web_auth_domain', `web_auth_domain is ${args.web_auth_domain}`);
  if (args.web_auth_domain_account !== i.serverSigningKey)
    throw new ChallengeRefused('server_account', 'web_auth_domain_account is not the SIGNING_KEY');
  const server = i.entries.find((e) => entryAddress(e) === i.serverSigningKey);
  if (!server) throw new ChallengeRefused('signature', 'no entry signed by the SIGNING_KEY');
  if (
    !i.mistakes.has('skip_sep45_signature_check') &&
    !verifyAccountEntry(server, i.serverSigningKey, passphrase)
  ) {
    throw new ChallengeRefused('signature', 'the server entry is not signed by the SIGNING_KEY');
  }
  if (!i.entries.some((e) => entryAddress(e) === i.account))
    throw new ChallengeRefused('account', 'no entry for this wallet account');
  return { passphrase };
}

/** Signature value for the test contract account: { public_key, signature }. */
export function contractAccountSignature(signer: Keypair, payload: Uint8Array): xdr.ScVal {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('public_key'),
      val: xdr.ScVal.scvBytes(signer.rawPublicKey()),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('signature'),
      val: xdr.ScVal.scvBytes(signer.sign(Buffer.from(payload))),
    }),
  ]);
}

/** Sign every entry whose credentials are the contract account. */
export async function signContractEntries(
  entries: xdr.SorobanAuthorizationEntry[],
  account: string,
  signer: Keypair,
  validUntil: number,
  passphrase: string,
): Promise<xdr.SorobanAuthorizationEntry[]> {
  return Promise.all(
    entries.map((e) =>
      entryAddress(e) === account
        ? authorizeEntry(
            e,
            async (_p, payload) => ({ signatureScVal: contractAccountSignature(signer, payload) }),
            validUntil,
            passphrase,
          )
        : e,
    ),
  );
}
