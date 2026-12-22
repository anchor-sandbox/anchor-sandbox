import { parse } from 'smol-toml';

export interface AnchorToml {
  NETWORK_PASSPHRASE?: string;
  SIGNING_KEY: string;
  WEB_AUTH_ENDPOINT: string;
  WEB_AUTH_FOR_CONTRACTS_ENDPOINT?: string;
  WEB_AUTH_CONTRACT_ID?: string;
  KYC_SERVER?: string;
  TRANSFER_SERVER_SEP0024?: string;
  ANCHOR_QUOTE_SERVER?: string;
  CURRENCIES?: Array<{ code: string; issuer?: string }>;
}

export function baseUrlFor(homeDomain: string): string {
  const host = homeDomain.replace(/:\d+$/, '');
  const local = host === 'localhost' || host === '127.0.0.1';
  return `${local ? 'http' : 'https'}://${homeDomain}`;
}

export async function fetchToml(homeDomain: string, f: typeof fetch): Promise<AnchorToml> {
  const res = await f(`${baseUrlFor(homeDomain)}/.well-known/stellar.toml`);
  if (!res.ok) throw new Error(`stellar.toml: HTTP ${res.status}`);
  const t = parse(await res.text()) as unknown as AnchorToml;
  if (typeof t.SIGNING_KEY !== 'string' || typeof t.WEB_AUTH_ENDPOINT !== 'string') {
    throw new Error('stellar.toml is missing SIGNING_KEY or WEB_AUTH_ENDPOINT');
  }
  return t;
}
