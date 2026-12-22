/**
 * SEP-45 (Stellar Web Authentication for Contract Accounts) challenge building and checking.
 * Followed: SEP-45 v0.1.1, "Challenge", "Token" and "Replay Prevention".
 */
import type { ChallengeVariant } from '@anchor-sandbox/engine';
import {
  Address,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  authorizeEntry,
  rpc,
  xdr,
} from '@stellar/stellar-sdk';
import { randomBytes } from 'node:crypto';

export const WEB_AUTH_FN = 'web_auth_verify';
/** Ledgers the server's signature on a challenge stays valid (about 5 minutes). */
export const SERVER_SIGNATURE_LEDGERS = 60;

export type WebAuthArgs = Record<string, string>;

/** Symbol→String map, keys sorted as Soroban requires. */
export function argsToScVal(args: WebAuthArgs): xdr.ScVal {
  const keys = Object.keys(args).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  return xdr.ScVal.scvMap(
    keys.map(
      (k) =>
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: xdr.ScVal.scvString(args[k]!) }),
    ),
  );
}

export function scValToArgs(v: xdr.ScVal): WebAuthArgs | undefined {
  if (v.type !== 'scvMap' || !v.value) return undefined;
  const out: WebAuthArgs = {};
  for (const e of v.value) {
    if (e.key.type !== 'scvSymbol' || e.val.type !== 'scvString') return undefined;
    out[String(e.key.value)] = String(e.val.value);
  }
  return out;
}

export function encodeEntries(entries: xdr.SorobanAuthorizationEntry[]): string {
  return xdr.encodeArray(xdr.SorobanAuthorizationEntry, entries, 'base64');
}

export function decodeEntries(b64: string): xdr.SorobanAuthorizationEntry[] {
  return xdr.decodeArray(xdr.SorobanAuthorizationEntry, b64, 'base64');
}

/** Signature value of a classic account: vec[{ public_key, signature }]. */
export function accountSignature(publicKey: string, signature: Uint8Array): xdr.ScVal {
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvMap([
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol('public_key'),
        val: xdr.ScVal.scvBytes(StrKey.decodeEd25519PublicKey(publicKey)),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol('signature'),
        val: xdr.ScVal.scvBytes(signature),
      }),
    ]),
  ]);
}

function randomNonce(): bigint {
  return randomBytes(8).readBigInt64BE(0);
}

export function unsignedEntry(
  address: string,
  contractId: string,
  args: WebAuthArgs,
  expirationLedger: number,
): xdr.SorobanAuthorizationEntry {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(address).toScAddress(),
        nonce: randomNonce(),
        signatureExpirationLedger: expirationLedger,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(contractId).toScAddress(),
          functionName: WEB_AUTH_FN,
          args: [argsToScVal(args)],
        }),
      ),
      subInvocations: [],
    }),
  });
}

export interface EntryView {
  /** Credentials address (G... or C...), or undefined for source-account credentials. */
  address?: string;
  credentialType: string;
  contractId?: string;
  functionName?: string;
  args?: WebAuthArgs;
  /** XDR of the single argument, to compare across entries. */
  argsXdr?: string;
  subInvocations: number;
  signatureExpirationLedger?: number;
  signed: boolean;
}

export function viewEntry(e: xdr.SorobanAuthorizationEntry): EntryView {
  const creds = e.credentials;
  const ac =
    creds.type === 'sorobanCredentialsAddress' || creds.type === 'sorobanCredentialsAddressV2'
      ? (creds.value as xdr.SorobanAddressCredentials)
      : undefined;
  const fn = e.rootInvocation.function;
  const view: EntryView = {
    credentialType: creds.type,
    subInvocations: e.rootInvocation.subInvocations.length,
    signed: ac ? ac.signature.type !== 'scvVoid' : false,
    ...(ac
      ? {
          address: Address.fromScAddress(ac.address).toString(),
          signatureExpirationLedger: ac.signatureExpirationLedger,
        }
      : {}),
  };
  if (fn.type === 'sorobanAuthorizedFunctionTypeContractFn') {
    const c = fn.value as xdr.InvokeContractArgs;
    view.contractId = Address.fromScAddress(c.contractAddress).toString();
    view.functionName = String(c.functionName);
    if (c.args.length === 1) {
      const a = scValToArgs(c.args[0]!);
      if (a) view.args = a;
      view.argsXdr = c.args[0]!.toXdr('base64');
    }
  }
  return view;
}

export interface BuildSep45Input {
  server: Keypair;
  account: string;
  contractId: string;
  homeDomain: string;
  webAuthDomain: string;
  passphrase: string;
  latestLedger: number;
  variant: ChallengeVariant;
  clientDomain?: string;
  clientDomainAccount?: string;
}

export interface BuiltSep45 {
  nonce: string;
  entries: xdr.SorobanAuthorizationEntry[];
  xdr: string;
  networkPassphrase: string;
  serverEntryXdr: string;
  contractId: string;
  args: WebAuthArgs;
  expirationLedger: number;
}

/** Build a challenge. Probe variants are deliberately wrong in exactly one way. */
export async function buildSep45Challenge(i: BuildSep45Input): Promise<BuiltSep45> {
  const nonce = randomBytes(24).toString('base64url');
  const args: WebAuthArgs = {
    account: i.account,
    home_domain: i.homeDomain,
    web_auth_domain: i.webAuthDomain,
    web_auth_domain_account: i.server.publicKey(),
    nonce,
    ...(i.clientDomain && i.clientDomainAccount
      ? { client_domain: i.clientDomain, client_domain_account: i.clientDomainAccount }
      : {}),
  };
  const contractId =
    i.variant === 'wrong_contract' ? StrKey.encodeContract(randomBytes(32)) : i.contractId;
  const passphrase =
    i.variant === 'wrong_network'
      ? i.passphrase === Networks.PUBLIC
        ? Networks.TESTNET
        : Networks.PUBLIC
      : i.passphrase;
  const expirationLedger = i.latestLedger + SERVER_SIGNATURE_LEDGERS;

  const serverEntry = unsignedEntry(i.server.publicKey(), contractId, args, expirationLedger);
  const signedServer =
    i.variant === 'bad_signature'
      ? // Claims to be the SIGNING_KEY's signature but is made by another key.
        await authorizeEntry(
          serverEntry,
          async (_preimage, payload) => ({
            signatureScVal: accountSignature(
              i.server.publicKey(),
              Keypair.random().sign(Buffer.from(payload)),
            ),
          }),
          expirationLedger,
          passphrase,
        )
      : await authorizeEntry(serverEntry, i.server, expirationLedger, passphrase);
  const entries = [signedServer, unsignedEntry(i.account, contractId, args, expirationLedger)];
  if (args.client_domain_account)
    entries.push(unsignedEntry(args.client_domain_account, contractId, args, expirationLedger));
  return {
    nonce,
    entries,
    xdr: encodeEntries(entries),
    networkPassphrase: passphrase,
    serverEntryXdr: signedServer.toXdr('base64'),
    contractId,
    args,
    expirationLedger,
  };
}

/** Confirms the signed entries authorize web_auth_verify, the way the network would. */
export interface Sep45Verifier {
  latestLedger(): Promise<number>;
  verify(input: {
    contractId: string;
    args: WebAuthArgs;
    entries: xdr.SorobanAuthorizationEntry[];
  }): Promise<{ ok: true } | { ok: false; reason: string }>;
}

/** Real verification: simulate web_auth_verify on Stellar RPC in enforcing auth mode. */
export class RpcSep45Verifier implements Sep45Verifier {
  private readonly server: rpc.Server;
  private readonly source: string;
  private readonly passphrase: string;
  constructor(opts: { rpcUrl: string; source: string; passphrase: string }) {
    this.server = new rpc.Server(opts.rpcUrl);
    this.source = opts.source;
    this.passphrase = opts.passphrase;
  }

  async latestLedger(): Promise<number> {
    return (await this.server.getLatestLedger()).sequence;
  }

  async verify(input: {
    contractId: string;
    args: WebAuthArgs;
    entries: xdr.SorobanAuthorizationEntry[];
  }) {
    const account = await this.server.getAccount(this.source);
    const tx = new TransactionBuilder(account, {
      fee: '1000000',
      networkPassphrase: this.passphrase,
    })
      .addOperation(
        Operation.invokeContractFunction({
          contract: input.contractId,
          function: WEB_AUTH_FN,
          args: [argsToScVal(input.args)],
          auth: input.entries,
        }),
      )
      .setTimeout(60)
      .build();
    const sim = await this.server.simulateTransaction(tx, undefined, 'enforce');
    if (rpc.Api.isSimulationError(sim))
      return { ok: false as const, reason: `simulation failed: ${sim.error.split('\n')[0]}` };
    return { ok: true as const };
  }
}
