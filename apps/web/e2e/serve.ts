// Starts two offline sandboxes that serve the built web app (apps/web/out) for the E2E tests:
// a local one on E2E_PORT and a hosted demo on E2E_PORT + 1. Offline: nothing touches the network.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createSandbox } from '@anchor-sandbox/server';

const port = Number(process.env.E2E_PORT ?? 4310);
const webDir = resolve(import.meta.dirname, '..', 'out');
const common = {
  mode: 'offline' as const,
  databaseUrl: ':memory:',
  webDir,
  logLevel: 'silent' as const,
  jwtSecret: 'e2e-secret-e2e-secret-e2e-secret-e2e',
};

const local = await createSandbox({
  ...common,
  port,
  publicUrl: `http://localhost:${port}`,
  dataDir: mkdtempSync(join(tmpdir(), 'anchor-sandbox-e2e-')),
});
// The hosted demo insists on an HTTPS public URL; the browser talks to the plain listener directly.
const hosted = await createSandbox({
  ...common,
  port: port + 1,
  hosted: true,
  publicUrl: `https://localhost:${port + 1}`,
  dataDir: mkdtempSync(join(tmpdir(), 'anchor-sandbox-e2e-hosted-')),
});
console.log(`local ${await local.listen()}`);
console.log(`hosted ${await hosted.listen()}`);

const stop = async () => {
  await Promise.allSettled([local.close(), hosted.close()]);
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
