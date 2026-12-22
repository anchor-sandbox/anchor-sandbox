import { readFileSync } from 'node:fs';
import { isScenarioId } from '@anchor-sandbox/engine';
import { parse } from 'smol-toml';
import type { ConfigInput } from './config.ts';

/** Keys allowed in anchor-sandbox.toml. There is deliberately no network key: testnet only. */
const KEYS = {
  offline: 'boolean',
  port: 'integer',
  host: 'string',
  public_url: 'string',
  home_domain: 'string',
  data_dir: 'string',
  database_url: 'string',
  scenario: 'string',
  time_scale: 'number',
  log_level: 'string',
} as const;

export const CONFIG_FILE_NAME = 'anchor-sandbox.toml';

/** Read and validate a config file. Unknown keys and wrong types are errors, never ignored. */
export function readConfigFile(path: string): ConfigInput {
  let doc: Record<string, unknown>;
  try {
    doc = parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  } catch (e) {
    throw new Error(`${path}: ${(e as Error).message}`);
  }
  return configFromDocument(doc, path);
}

export function configFromDocument(
  doc: Record<string, unknown>,
  where = CONFIG_FILE_NAME,
): ConfigInput {
  const out: ConfigInput = {};
  for (const [k, v] of Object.entries(doc)) {
    const type = KEYS[k as keyof typeof KEYS];
    if (!type) {
      const hint = /network|passphrase|mainnet|public/.test(k)
        ? ' (AnchorSandbox runs on testnet only)'
        : '';
      throw new Error(
        `${where}: unknown key "${k}"${hint}. Allowed: ${Object.keys(KEYS).join(', ')}`,
      );
    }
    const ok =
      type === 'integer'
        ? Number.isInteger(typeof v === 'bigint' ? Number(v) : v)
        : type === 'number'
          ? typeof v === 'number' || typeof v === 'bigint'
          : typeof v === type;
    if (!ok) throw new Error(`${where}: "${k}" must be ${type === 'integer' ? 'an' : 'a'} ${type}`);
  }
  const num = (v: unknown) => (typeof v === 'bigint' ? Number(v) : (v as number));
  if (doc.offline !== undefined) out.mode = doc.offline ? 'offline' : 'testnet';
  if (doc.port !== undefined) out.port = num(doc.port);
  if (doc.host !== undefined) out.host = doc.host as string;
  if (doc.public_url !== undefined) out.publicUrl = doc.public_url as string;
  if (doc.home_domain !== undefined) out.homeDomain = doc.home_domain as string;
  if (doc.data_dir !== undefined) out.dataDir = doc.data_dir as string;
  if (doc.database_url !== undefined) out.databaseUrl = doc.database_url as string;
  if (doc.time_scale !== undefined) out.timeScale = num(doc.time_scale);
  if (doc.scenario !== undefined) {
    if (!isScenarioId(doc.scenario))
      throw new Error(`${where}: unknown scenario "${String(doc.scenario)}"`);
    out.defaultScenario = doc.scenario;
  }
  if (doc.log_level !== undefined) {
    if (!['silent', 'info', 'debug'].includes(doc.log_level as string))
      throw new Error(`${where}: log_level must be silent, info or debug`);
    out.logLevel = doc.log_level as ConfigInput['logLevel'];
  }
  return out;
}
