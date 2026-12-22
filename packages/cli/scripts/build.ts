// Bundle the CLI and library for npm: workspace packages are inlined, npm dependencies stay
// external, and the built web app and contract Wasm are copied next to dist/.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const pkg = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(pkg, '..', '..');
const external = [
  '@fastify/cors',
  '@fastify/formbody',
  '@fastify/multipart',
  '@stellar/stellar-sdk',
  'fastify',
  'jose',
  'pg',
  'smol-toml',
];

rmSync(join(pkg, 'dist'), { recursive: true, force: true });
await build({
  entryPoints: { bin: join(pkg, 'src/bin.ts'), index: join(pkg, 'src/index.ts') },
  outdir: join(pkg, 'dist'),
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  external,
  conditions: ['development'],
  sourcemap: true,
  legalComments: 'none',
  logLevel: 'warning',
});
cpSync(join(pkg, 'types', 'index.d.ts'), join(pkg, 'dist', 'index.d.ts'));
// npm shows the package README; the licence travels with the code.
cpSync(join(root, 'LICENSE'), join(pkg, 'LICENSE'));

const web = join(root, 'apps', 'web', 'out');
if (!existsSync(join(web, 'index.html'))) {
  console.log('building the web app…');
  execFileSync('pnpm', ['--filter', '@anchor-sandbox/web', 'build'], {
    cwd: root,
    stdio: 'inherit',
  });
}
rmSync(join(pkg, 'web'), { recursive: true, force: true });
cpSync(web, join(pkg, 'web'), { recursive: true });

const wasmDir = join(root, 'target', 'wasm32v1-none', 'release');
const wasm = ['anchor_sandbox_web_auth.wasm', 'anchor_sandbox_test_account.wasm'];
rmSync(join(pkg, 'wasm'), { recursive: true, force: true });
mkdirSync(join(pkg, 'wasm'));
for (const w of wasm) {
  if (!existsSync(join(wasmDir, w))) {
    throw new Error(
      `${w} is missing: run "stellar contract build" first (SEP-45 needs the web auth contract)`,
    );
  }
  cpSync(join(wasmDir, w), join(pkg, 'wasm', w));
}
console.log('built dist/, web/ and wasm/');
