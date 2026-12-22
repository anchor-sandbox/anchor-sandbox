import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Sandbox } from '../src/index.ts';
import { offlineSandbox } from './helpers.ts';

function webDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'anchor-sandbox-web-'));
  mkdirSync(join(dir, 'report'));
  mkdirSync(join(dir, '_next', 'static'), { recursive: true });
  writeFileSync(join(dir, 'index.html'), '<p>home</p>');
  writeFileSync(join(dir, 'inspector.html'), '<p>inspector</p>');
  writeFileSync(join(dir, 'report', '_.html'), '<p>report shell</p>');
  writeFileSync(join(dir, '_next', 'static', 'app.js'), 'console.log(1)');
  return dir;
}

let sb: Sandbox | undefined;
afterEach(async () => {
  await sb?.close();
  sb = undefined;
});

describe('web app serving', () => {
  it('serves pages, the report shell and assets; keeps API 404s as JSON; refuses traversal', async () => {
    sb = await offlineSandbox({ webDir: webDir() });
    const get = (url: string) => sb!.app.inject({ url });
    expect((await get('/')).body).toBe('<p>home</p>');
    expect((await get('/inspector')).body).toBe('<p>inspector</p>');
    expect((await get('/inspector/')).body).toBe('<p>inspector</p>');
    const report = await get('/report/AbCdEfGhIjKlMnOp');
    expect(report.body).toBe('<p>report shell</p>');
    expect(report.headers['content-type']).toMatch(/text\/html/);
    const asset = await get('/_next/static/app.js');
    expect(asset.headers['cache-control']).toContain('immutable');
    expect(asset.headers['content-type']).toMatch(/javascript/);
    const missing = await get('/no-such-page');
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ error: 'no route GET /no-such-page' });
    for (const bad of ['/../package.json', '/%2e%2e/%2e%2e/etc/passwd', '/report/../../x']) {
      expect((await get(bad)).statusCode).toBe(404);
    }
    expect((await sb.app.inject({ method: 'POST', url: '/inspector' })).statusCode).toBe(404);
    // API routes still win.
    expect((await get('/health')).json()).toMatchObject({ ok: true });
  });
});
