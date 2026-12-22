import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyReply, FastifyRequest } from 'fastify';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
};

/** Find the built web app: ANCHOR_SANDBOX_WEB_DIR, next to the bundled CLI, or apps/web/out. */
export function findWebDir(configured?: string): string | undefined {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    configured,
    join(here, 'web'),
    join(here, '..', 'web'),
    join(here, '..', '..', '..', 'apps', 'web', 'out'),
  ];
  for (const c of candidates) if (c && existsSync(join(c, 'index.html'))) return resolve(c);
  return undefined;
}

/** Route names that the static export serves as one shell page each (the id is read in the browser). */
const DYNAMIC = [{ prefix: '/report/', file: 'report/_.html' }];

/** Serve the static web export for GET requests that no API route answered. */
export function webHandler(dir: string) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<boolean> => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    let path: string;
    try {
      path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch {
      return false;
    }
    const tries: string[] = [];
    const dyn = DYNAMIC.find(
      (d) =>
        path.startsWith(d.prefix) &&
        path.length > d.prefix.length &&
        !path.slice(d.prefix.length).includes('/'),
    );
    if (dyn) tries.push(dyn.file);
    else if (path === '/' || path === '') tries.push('index.html');
    else {
      const p = path.replace(/\/+$/, '');
      tries.push(p, `${p}.html`, `${p}/index.html`);
    }
    for (const t of tries) {
      const file = normalize(join(dir, t));
      if (!file.startsWith(dir + sep)) continue; // no path traversal
      if (!existsSync(file) || !statSync(file).isFile()) continue;
      const type = TYPES[extname(file)] ?? 'application/octet-stream';
      const immutable = file.includes(`${sep}_next${sep}static${sep}`);
      reply
        .type(type)
        .header('cache-control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache')
        .header('x-content-type-options', 'nosniff');
      if (type.startsWith('text/html')) {
        // The hosted pages may be shown in a wallet's popup or iframe (SEP-24), so framing is allowed.
        reply.header('referrer-policy', 'no-referrer');
      }
      await reply.send(await readFile(file));
      return true;
    }
    return false;
  };
}
