import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig, readConfigFile } from '../src/index.ts';

function file(text: string): string {
  const p = join(mkdtempSync(join(tmpdir(), 'as-config-')), 'anchor-sandbox.toml');
  writeFileSync(p, text);
  return p;
}

describe('anchor-sandbox.toml', () => {
  it('maps every key onto the configuration', () => {
    const c = readConfigFile(
      file(`offline = true
port = 9100
host = "0.0.0.0"
public_url = "http://localhost:9100"
data_dir = "/tmp/x"
scenario = "stuck_pending"
time_scale = 0.25
log_level = "silent"
`),
    );
    expect(c).toEqual({
      mode: 'offline',
      port: 9100,
      host: '0.0.0.0',
      publicUrl: 'http://localhost:9100',
      dataDir: '/tmp/x',
      defaultScenario: 'stuck_pending',
      timeScale: 0.25,
      logLevel: 'silent',
    });
    const cfg = loadConfig(c, {});
    expect(cfg).toMatchObject({
      mode: 'offline',
      defaultScenario: 'stuck_pending',
      timeScale: 0.25,
    });
  });

  it('rejects unknown keys, wrong types, unknown scenarios and any network setting', () => {
    expect(() => readConfigFile(file('scenrio = "x"'))).toThrow(/unknown key "scenrio"/);
    expect(() => readConfigFile(file('port = "8000"'))).toThrow(/"port" must be an integer/);
    expect(() => readConfigFile(file('scenario = "nope"'))).toThrow(/unknown scenario "nope"/);
    expect(() =>
      readConfigFile(file('network_passphrase = "Public Global Stellar Network ; September 2015"')),
    ).toThrow(/testnet only/);
    expect(() => readConfigFile(file('this is not toml'))).toThrow(/anchor-sandbox\.toml/);
  });
});
