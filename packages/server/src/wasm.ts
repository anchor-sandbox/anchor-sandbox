import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Find a compiled contract. Looked up in ANCHOR_SANDBOX_WASM_DIR, next to the bundled CLI
 * (wasm/), and in the repository's `stellar contract build` output.
 */
export function findWasm(
  name: 'anchor_sandbox_web_auth' | 'anchor_sandbox_test_account',
  env: NodeJS.ProcessEnv = process.env,
): Uint8Array | undefined {
  const file = `${name}.wasm`;
  const here = fileURLToPath(new URL('.', import.meta.url));
  const candidates = [
    ...(env.ANCHOR_SANDBOX_WASM_DIR ? [join(env.ANCHOR_SANDBOX_WASM_DIR, file)] : []),
    join(here, 'wasm', file),
    join(here, '..', 'wasm', file),
    join(here, '..', '..', '..', 'target', 'wasm32v1-none', 'release', file),
  ];
  for (const c of candidates) if (existsSync(c)) return readFileSync(c);
  return undefined;
}
