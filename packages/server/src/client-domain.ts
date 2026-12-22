import { StrKey } from '@stellar/stellar-sdk';
import { parse } from 'smol-toml';
import { isLocalDomain } from './config.ts';
import { safeFetch } from './net.ts';

/**
 * Fetch the SIGNING_KEY a client domain publishes in its stellar.toml (SEP-10/SEP-45
 * "Verifying the Client Domain"). Private addresses are refused; loopback is allowed only when
 * the sandbox itself runs on localhost and the client domain is also local.
 */
export async function fetchClientSigningKey(
  clientDomain: string,
  sandboxIsLocal: boolean,
): Promise<string> {
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(clientDomain))
    throw new Error('client_domain must be a host name');
  const local = isLocalDomain(clientDomain);
  if (local && !sandboxIsLocal)
    throw new Error('client_domain may not be a local address on the hosted sandbox');
  const scheme = local ? 'http' : 'https';
  const res = await safeFetch(`${scheme}://${clientDomain}/.well-known/stellar.toml`, {
    allowLoopback: local && sandboxIsLocal,
    timeoutMs: 5000,
  });
  if (res.status !== 200)
    throw new Error(`${clientDomain} answered ${res.status} for stellar.toml`);
  let parsed: Record<string, unknown>;
  try {
    parsed = parse(res.body) as Record<string, unknown>;
  } catch {
    throw new Error(`${clientDomain}/.well-known/stellar.toml is not valid TOML`);
  }
  const key = parsed.SIGNING_KEY;
  if (typeof key !== 'string' || !StrKey.isValidEd25519PublicKey(key)) {
    throw new Error(`${clientDomain}/.well-known/stellar.toml has no valid SIGNING_KEY`);
  }
  return key;
}
