import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';

/**
 * Outbound HTTP for callbacks and client-domain lookups, with private-network blocking.
 * The check runs inside the socket's DNS lookup, so a hostname cannot resolve to a public
 * address for the check and a private one for the connection (DNS rebinding).
 */
const blocked4 = new BlockList();
const blocked6 = new BlockList();
// IPv4 private, loopback, link-local, CGNAT, multicast and reserved ranges.
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked4.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['2001:db8::', 32],
] as const) {
  blocked6.addSubnet(net, prefix, 'ipv6');
}

const loopback = new BlockList();
loopback.addSubnet('127.0.0.0', 8, 'ipv4');
loopback.addAddress('::1', 'ipv6');

export function isLoopbackAddress(ip: string): boolean {
  const family = isIP(ip) === 6 ? 'ipv6' : 'ipv4';
  return loopback.check(ip, family);
}

export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 0) return true;
  if (v === 4) return blocked4.check(ip, 'ipv4');
  // IPv4-mapped (::ffff:a.b.c.d) and NAT64 (64:ff9b::a.b.c.d) addresses: judge the embedded IPv4.
  const embedded = /^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (embedded) return blocked4.check(embedded[1]!, 'ipv4');
  if (/^(::ffff:|64:ff9b::)/i.test(ip)) return true;
  return blocked6.check(ip, 'ipv6');
}

export class BlockedAddressError extends Error {
  constructor(host: string, ip: string) {
    super(`refusing to connect to ${host} (${ip}): private network addresses are blocked`);
    this.name = 'BlockedAddressError';
  }
}

export interface SafeFetchOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  /** Allow loopback addresses (local mode only, so wallets on the same machine can receive callbacks). */
  allowLoopback?: boolean;
  maxBytes?: number;
}

export interface SafeResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

type LookupCb = (
  err: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

function guardedLookup(allowLoopback: boolean) {
  return (hostname: string, options: { all?: boolean }, cb: LookupCb) => {
    dnsLookup(hostname, { all: true }, (err, addresses) => {
      if (err) return cb(err, '', 0);
      const list = addresses as LookupAddress[];
      for (const a of list) {
        const ok = !isPrivateAddress(a.address) || (allowLoopback && isLoopbackAddress(a.address));
        if (!ok) return cb(new BlockedAddressError(hostname, a.address), '', 0);
      }
      if (options.all) return cb(null, list);
      const first = list[0];
      if (!first) return cb(new Error(`no address for ${hostname}`), '', 0);
      cb(null, first.address, first.family);
    });
  };
}

export async function safeFetch(
  rawUrl: string,
  opts: SafeFetchOptions = {},
): Promise<SafeResponse> {
  const url = new URL(rawUrl);
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new Error(`unsupported protocol ${url.protocol}`);
  const allowLoopback = opts.allowLoopback ?? false;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) {
    const ok = !isPrivateAddress(host) || (allowLoopback && isLoopbackAddress(host));
    if (!ok) throw new BlockedAddressError(host, host);
  }
  const mod = url.protocol === 'https:' ? https : http;
  const maxBytes = opts.maxBytes ?? 256 * 1024;
  return new Promise<SafeResponse>((resolve, reject) => {
    const req = mod.request(
      url,
      {
        method: opts.method ?? 'GET',
        headers: { 'user-agent': 'AnchorSandbox', ...(opts.headers ?? {}) },
        lookup: guardedLookup(allowLoopback) as never,
        timeout: opts.timeoutMs ?? 5_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            req.destroy(new Error(`response from ${url.host} is larger than ${maxBytes} bytes`));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error(`request to ${url.host} timed out`)));
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}
