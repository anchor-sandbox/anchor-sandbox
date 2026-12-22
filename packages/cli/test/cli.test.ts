import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair } from '@stellar/stellar-sdk';
import { TestWallet } from '@anchor-sandbox/test-wallet';
import { describe, expect, it } from 'vitest';
import { assertNoFailedRules, startSandbox } from '../src/index.ts';
import { loadDotEnv, main, sandboxOptions } from '../src/cli.ts';

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, o: (s: string) => out.push(s), e: (s: string) => err.push(s) };
}

const FIXTURE = join(import.meta.dirname, 'fixtures', 'wallet.ts');

describe('library', () => {
  it('starts an offline sandbox on a free port, grades a wallet and asserts on rules', async () => {
    const sb = await startSandbox({ timeScale: 0.05 });
    try {
      expect(sb.homeDomain).toMatch(/^localhost:\d+$/);
      expect(sb.homeDomain).not.toBe('localhost:0');
      await sb.control.startRun();
      const good = new TestWallet({
        homeDomain: sb.homeDomain,
        signer: Keypair.random(),
        pollIntervalMs: 1100,
      });
      expect((await good.deposit({ amount: '10', timeoutMs: 30_000 })).transaction.status).toBe(
        'completed',
      );
      const ok = await sb.control.report();
      expect(ok.report.mode).toBe('offline');
      expect(() => assertNoFailedRules(ok.report)).not.toThrow();

      await sb.control.startRun();
      const bad = new TestWallet({
        homeDomain: sb.homeDomain,
        signer: Keypair.random(),
        pollIntervalMs: 1100,
        mistakes: ['skip_toml'],
      });
      await bad.deposit({ amount: '10', timeoutMs: 30_000 });
      const r = await sb.control.report({ failOn: ['sep1.discovery'] });
      expect(r.ok).toBe(false);
      expect(r.failed).toEqual(['sep1.discovery']);
      expect(() => assertNoFailedRules(r.report)).toThrow(/sep1\.discovery/);
      expect(() => assertNoFailedRules(r.report, ['sep24.single_payment'])).not.toThrow();
    } finally {
      await sb.close();
    }
  }, 60_000);
});

describe('anchor-sandbox command', () => {
  it('prints help and version, and rejects unknown commands and options', async () => {
    let c = capture();
    expect(await main(['--help'], c.o, c.e)).toBe(0);
    expect(c.out.join('\n')).toContain('Sandbox, no real money. Stellar testnet, unaudited.');
    expect(c.out.join('\n')).toContain('no option for the public network');
    c = capture();
    expect(await main(['--version'], c.o, c.e)).toBe(0);
    expect(c.out).toEqual(['0.1.0']);
    c = capture();
    expect(await main(['deploy'], c.o, c.e)).toBe(2);
    c = capture();
    expect(await main(['start', '--network', 'public'], c.o, c.e)).toBe(2);
    expect(c.err.join('\n')).toMatch(/network/);
    c = capture();
    expect(await main(['run', '--offline'], c.o, c.e)).toBe(2);
    expect(c.err.join('\n')).toContain('run needs a command after --');
  });

  it('reads anchor-sandbox.toml and lets flags win', () => {
    const dir = mkdtempSync(join(tmpdir(), 'as-cli-'));
    writeFileSync(
      join(dir, 'anchor-sandbox.toml'),
      'offline = true\nscenario = "stuck_pending"\nport = 9001\n',
    );
    expect(sandboxOptions({}, dir)).toEqual({
      mode: 'offline',
      defaultScenario: 'stuck_pending',
      port: 9001,
    });
    expect(sandboxOptions({ port: '9002', scenario: 'partial_refund' }, dir)).toMatchObject({
      port: 9002,
      defaultScenario: 'partial_refund',
    });
    expect(() => sandboxOptions({ config: 'missing.toml' }, dir)).toThrow(/config file not found/);
  });

  it('run: starts a sandbox, runs the command, writes reports and fails on chosen rules', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'as-run-'));
    const base = [
      'run',
      '--offline',
      '--port',
      '0',
      '--time-scale',
      '0.05',
      '--data-dir',
      dir,
      '--database-url',
      ':memory:',
    ];

    let c = capture();
    const summary = join(dir, 'summary.md');
    process.env.GITHUB_STEP_SUMMARY = summary;
    let code: number;
    try {
      code = await main(
        [...base, '--out', join(dir, 'good'), '--', process.execPath, FIXTURE],
        c.o,
        c.e,
      );
    } finally {
      delete process.env.GITHUB_STEP_SUMMARY;
    }
    expect(code, c.err.join('\n')).toBe(0);
    expect(readFileSync(summary, 'utf8')).toContain('| ✅ | `sep1.discovery` |');
    const good = JSON.parse(readFileSync(join(dir, 'good', 'report.json'), 'utf8'));
    expect(good.summary.fail).toBe(0);
    expect(readFileSync(join(dir, 'good', 'report.junit.xml'), 'utf8')).toContain('<testsuites');
    expect(readFileSync(join(dir, 'good', 'report.html'), 'utf8')).toContain(
      'Offline mode: every payment in this report was simulated.',
    );

    process.env.WALLET_MISTAKES = 'skip_info';
    try {
      c = capture();
      code = await main(
        [...base, '--out', join(dir, 'bad'), '--', process.execPath, FIXTURE],
        c.o,
        c.e,
      );
      expect(code).toBe(1);
      expect(c.err.join('\n')).toContain('Failed rules: sep24.checks_info');
      c = capture();
      code = await main(
        [
          ...base,
          '--out',
          join(dir, 'bad2'),
          '--fail-on',
          'sep1.discovery',
          '--',
          process.execPath,
          FIXTURE,
        ],
        c.o,
        c.e,
      );
      expect(code).toBe(0);
      c = capture();
      code = await main(
        [...base, '--out', join(dir, 'bad3'), '--fail-on', 'none', '--', process.execPath, FIXTURE],
        c.o,
        c.e,
      );
      expect(code).toBe(0);
    } finally {
      delete process.env.WALLET_MISTAKES;
    }

    process.env.WALLET_EXIT = '3';
    try {
      c = capture();
      code = await main(
        [...base, '--out', join(dir, 'exit'), '--', process.execPath, FIXTURE],
        c.o,
        c.e,
      );
      expect(code).toBe(3);
    } finally {
      delete process.env.WALLET_EXIT;
    }
  }, 120_000);

  it('report: grades a running sandbox in every format', async () => {
    const sb = await startSandbox();
    try {
      const out = join(mkdtempSync(join(tmpdir(), 'as-report-')), 'r.xml');
      let c = capture();
      expect(
        await main(['report', '--url', sb.control.url, '--format', 'junit', '-o', out], c.o, c.e),
      ).toBe(0);
      expect(readFileSync(out, 'utf8')).toContain('<testsuites');
      c = capture();
      expect(await main(['report', '--url', sb.control.url], c.o, c.e)).toBe(0);
      expect(c.out.join('\n')).toMatch(/0 pass, 0 fail, \d+ not tested/);
      c = capture();
      expect(await main(['report', '--url', sb.control.url, '--format', 'pdf'], c.o, c.e)).toBe(2);
    } finally {
      await sb.close();
    }
  });
});

describe('.env', () => {
  it('fills in variables the shell has not set, and the sandbox reads them', () => {
    const dir = mkdtempSync(join(tmpdir(), 'anchor-sandbox-env-'));
    writeFileSync(
      join(dir, '.env'),
      'ANCHOR_SANDBOX_SCENARIO=stuck_pending\nANCHOR_SANDBOX_PORT=9100\n# a comment\n',
    );
    const env: NodeJS.ProcessEnv = { ANCHOR_SANDBOX_PORT: '9200' };
    expect(loadDotEnv(dir, env)).toEqual(['ANCHOR_SANDBOX_SCENARIO']);
    expect(env).toEqual({ ANCHOR_SANDBOX_PORT: '9200', ANCHOR_SANDBOX_SCENARIO: 'stuck_pending' });
    expect(loadDotEnv(mkdtempSync(join(tmpdir(), 'anchor-sandbox-noenv-')), env)).toEqual([]);
  });
});
