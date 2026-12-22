import type { Keypair } from '@stellar/stellar-sdk';
import { safeFetch } from './net.ts';

/**
 * SEP-24 "URL Callback signature": sign "<timestamp>.<host>.<body>" with SIGNING_KEY and send
 * it as `Signature: t=<timestamp>, s=<base64>` (plus the deprecated X-Stellar-Signature).
 */
export function signCallback(
  signing: Keypair,
  url: string,
  body: string,
  now = Date.now(),
): string {
  const t = Math.floor(now / 1000);
  const host = new URL(url).host;
  const sig = Buffer.from(signing.sign(Buffer.from(`${t}.${host}.${body}`))).toString('base64');
  return `t=${t}, s=${sig}`;
}

export function verifyCallbackSignature(
  publicKeyVerify: (data: Buffer, sig: Buffer) => boolean,
  header: string,
  host: string,
  body: string,
): boolean {
  const m = /t=(\d+),\s*s=([A-Za-z0-9+/=]+)/.exec(header);
  if (!m) return false;
  return publicKeyVerify(Buffer.from(`${m[1]}.${host}.${body}`), Buffer.from(m[2]!, 'base64'));
}

export interface CallbackResult {
  url: string;
  status?: number;
  error?: string;
}

export async function sendCallback(
  signing: Keypair,
  url: string,
  payload: unknown,
  allowLoopback: boolean,
): Promise<CallbackResult> {
  const body = JSON.stringify(payload);
  const signature = signCallback(signing, url, body);
  try {
    const res = await safeFetch(url, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/json', signature, 'x-stellar-signature': signature },
      allowLoopback,
      timeoutMs: 5000,
    });
    return { url, status: res.status };
  } catch (e) {
    return { url, error: (e as Error).message };
  }
}
