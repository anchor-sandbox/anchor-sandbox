import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs, parseEnv } from 'node:util';
import {
  CONFIG_FILE_NAME,
  createSandbox,
  readConfigFile,
  type ConfigInput,
} from '@anchor-sandbox/server';
import { ControlClient, type ReportResponse } from './library.ts';
import { VERSION } from './version.ts';

const NOTICE = 'Sandbox, no real money. Stellar testnet, unaudited.';

const HELP = `anchor-sandbox ${VERSION}: a fake SEP anchor that misbehaves on purpose and grades your wallet.
${NOTICE}

Usage:
  anchor-sandbox start [options]              Run the sandbox until you stop it
  anchor-sandbox run [options] -- <command>   Start it, run your wallet's tests, grade them
  anchor-sandbox report [options]             Grade the current run of a running sandbox

Sandbox options (start and run):
  --offline              Skip the network; every payment is simulated and labelled so
  --port <n>             Port to listen on (default 8000)
  --host <h>             Interface to listen on (default 127.0.0.1)
  --public-url <url>     URL wallets use, if not http://localhost:<port>
  --home-domain <d>      Home domain, if not the host of the public URL
  --scenario <id>        Scenario at start (default successful_deposit)
  --time-scale <x>       Multiply scenario delays (0.1 = ten times faster)
  --data-dir <dir>       Keys and SQLite database (default ~/.anchor-sandbox)
  --database-url <url>   postgres://... instead of SQLite
  --config <file>        Read options from a TOML file (default ./${CONFIG_FILE_NAME} if present)
  --log-level <level>    silent, info or debug

Run and report options:
  --fail-on <rules>      Comma-separated rule ids that fail the command (default: any failed rule;
                         "none" never fails on rules)
  --out <dir>            Where run writes report.json, report.html and report.junit.xml
                         (default ./anchor-sandbox-report)
  --url <url>            report: the sandbox to grade (default http://localhost:8000)
  --session <id>         report: hosted demo session id (or ANCHOR_SANDBOX_SESSION)
  --token <token>        report: hosted demo session token (or ANCHOR_SANDBOX_TOKEN)
  --format <f>           report: text (default), json, html or junit
  -o, --output <file>    report: write the report to a file instead of stdout

Flags win over anchor-sandbox.toml, which wins over environment variables (ANCHOR_SANDBOX_*,
also read from ./.env; shell variables win over the file).

There is no option for the public network: AnchorSandbox only runs on Stellar testnet.
`;

const SANDBOX_OPTIONS = {
  offline: { type: 'boolean' },
  port: { type: 'string' },
  host: { type: 'string' },
  'public-url': { type: 'string' },
  'home-domain': { type: 'string' },
  scenario: { type: 'string' },
  'time-scale': { type: 'string' },
  'data-dir': { type: 'string' },
  'database-url': { type: 'string' },
  config: { type: 'string' },
  'log-level': { type: 'string' },
} as const;

type Values = Record<string, string | boolean | undefined>;

function num(v: string | boolean | undefined, name: string): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new UsageError(`--${name} must be a number`);
  return n;
}

export class UsageError extends Error {}

/** Merge the config file (if any) with command-line options; flags win. */
/**
 * Read ./.env into the environment for start, run and report. Variables already set in the
 * shell win over the file; flags and anchor-sandbox.toml win over both.
 */
export function loadDotEnv(cwd = process.cwd(), env: NodeJS.ProcessEnv = process.env): string[] {
  const file = join(cwd, '.env');
  if (!existsSync(file)) return [];
  const set: string[] = [];
  for (const [k, v] of Object.entries(parseEnv(readFileSync(file, 'utf8')))) {
    if (env[k] === undefined && v !== undefined) {
      env[k] = v;
      set.push(k);
    }
  }
  return set;
}

export function sandboxOptions(v: Values, cwd = process.cwd()): ConfigInput {
  const file = typeof v.config === 'string' ? resolve(cwd, v.config) : join(cwd, CONFIG_FILE_NAME);
  if (typeof v.config === 'string' && !existsSync(file))
    throw new UsageError(`config file not found: ${file}`);
  const fromFile = existsSync(file) ? readConfigFile(file) : {};
  const o: ConfigInput = { ...fromFile };
  if (v.offline) o.mode = 'offline';
  const port = num(v.port, 'port');
  if (port !== undefined) o.port = port;
  if (typeof v.host === 'string') o.host = v.host;
  if (typeof v['public-url'] === 'string') o.publicUrl = v['public-url'];
  if (typeof v['home-domain'] === 'string') o.homeDomain = v['home-domain'];
  if (typeof v.scenario === 'string')
    o.defaultScenario = v.scenario as ConfigInput['defaultScenario'];
  const ts = num(v['time-scale'], 'time-scale');
  if (ts !== undefined) o.timeScale = ts;
  if (typeof v['data-dir'] === 'string') o.dataDir = v['data-dir'];
  if (typeof v['database-url'] === 'string') o.databaseUrl = v['database-url'];
  if (typeof v['log-level'] === 'string') o.logLevel = v['log-level'] as ConfigInput['logLevel'];
  return o;
}

function failOnList(v: string | boolean | undefined): string[] | undefined | 'none' {
  if (typeof v !== 'string') return undefined;
  if (v.trim() === 'none') return 'none';
  return v
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function summarize(r: ReportResponse): string {
  const icon = { pass: '✓', fail: '✗', not_tested: '-', not_observable: '?' } as const;
  const lines = [
    `Wallet report ${r.report.id} (${r.report.mode === 'offline' ? 'offline: every payment was simulated' : 'testnet'})`,
    ...r.report.results.map((x) =>
      `  ${icon[x.status]} ${x.ruleId.padEnd(42)} ${x.status === 'pass' ? '' : x.summary}`.trimEnd(),
    ),
    `  ${r.report.summary.pass} pass, ${r.report.summary.fail} fail, ${r.report.summary.not_tested} not tested, ${r.report.summary.not_observable} not observable`,
    `  ${r.links.page}`,
  ];
  return lines.join('\n');
}

/** A Markdown table for GitHub's job summary. */
export function markdownSummary(r: ReportResponse): string {
  const icon = { pass: '✅', fail: '❌', not_tested: '➖', not_observable: '👁️' } as const;
  const esc = (t: string) => t.replace(/\|/g, '\\|').replace(/\n/g, ' ');
  return [
    `### AnchorSandbox wallet report`,
    ``,
    `${r.report.summary.pass} pass, ${r.report.summary.fail} fail, ${r.report.summary.not_tested} not tested, ${r.report.summary.not_observable} not observable.` +
      (r.report.mode === 'offline'
        ? ' Offline mode: every payment was simulated.'
        : ' Payments were real testnet transactions.'),
    ``,
    `| | Rule | Result |`,
    `|---|---|---|`,
    ...r.report.results.map((x) => `| ${icon[x.status]} | \`${x.ruleId}\` | ${esc(x.summary)} |`),
    ``,
  ].join('\n');
}

async function start(argv: string[], out: (s: string) => void): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: SANDBOX_OPTIONS,
    strict: true,
    allowPositionals: false,
  });
  const sb = await createSandbox(sandboxOptions(values));
  const url = await sb.listen();
  const c = sb.config;
  out(`AnchorSandbox ${VERSION}. ${NOTICE}`);
  out(
    c.mode === 'offline'
      ? 'Mode: offline. No network; every payment is simulated.'
      : 'Mode: testnet. Payments are real testnet transactions.',
  );
  for (const s of sb.setupSteps) out(`  ${s}`);
  out('');
  out(`  Home domain for your wallet:  ${c.homeDomain}`);
  out(`  stellar.toml:                 ${c.publicUrl}/.well-known/stellar.toml`);
  out(`  Inspector:                    ${c.publicUrl}/inspector`);
  out(
    `  Scenario:                     ${c.defaultScenario}${c.timeScale !== 1 ? ` (time scale ${c.timeScale})` : ''}`,
  );
  out(`  Listening on                  ${url}`);
  out('');
  out('Press Ctrl+C to stop.');
  await new Promise<void>((done) => {
    const stop = () => {
      out('Stopping…');
      sb.close().then(done, done);
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  return 0;
}

async function run(
  argv: string[],
  out: (s: string) => void,
  err: (s: string) => void,
): Promise<number> {
  const sep = argv.indexOf('--');
  const own = sep === -1 ? argv : argv.slice(0, sep);
  const command = sep === -1 ? [] : argv.slice(sep + 1);
  if (command.length === 0)
    throw new UsageError(
      'run needs a command after --, for example: anchor-sandbox run --offline -- npm test',
    );
  const { values } = parseArgs({
    args: own,
    options: { ...SANDBOX_OPTIONS, 'fail-on': { type: 'string' }, out: { type: 'string' } },
    strict: true,
    allowPositionals: false,
  });
  const failOn = failOnList(values['fail-on']);
  const outDir = resolve(typeof values.out === 'string' ? values.out : 'anchor-sandbox-report');
  const sb = await createSandbox({ logLevel: 'silent', ...sandboxOptions(values) });
  const url = await sb.listen();
  const control = new ControlClient(url.replace('0.0.0.0', '127.0.0.1'));
  try {
    await control.startRun();
    out(
      `AnchorSandbox (${sb.config.mode}) at ${sb.config.publicUrl}, home domain ${sb.config.homeDomain}. ${NOTICE}`,
    );
    out(`Running: ${command.join(' ')}`);
    const code = await new Promise<number>((done) => {
      const child = spawn(command[0]!, command.slice(1), {
        stdio: 'inherit',
        env: {
          ...process.env,
          ANCHOR_SANDBOX_URL: sb.config.publicUrl,
          ANCHOR_SANDBOX_HOME_DOMAIN: sb.config.homeDomain,
          ANCHOR_SANDBOX_CONTROL_URL: control.url,
          ANCHOR_SANDBOX_MODE: sb.config.mode,
        },
        shell: process.platform === 'win32',
      });
      child.on('error', (e) => {
        err(`could not start ${command[0]}: ${e.message}`);
        done(127);
      });
      child.on('exit', (c, signal) => done(c ?? (signal ? 128 : 1)));
    });
    const r = await control.report(failOn && failOn !== 'none' ? { failOn } : {});
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'report.json'), JSON.stringify(r.report, null, 2) + '\n');
    writeFileSync(join(outDir, 'report.html'), await control.reportFile(r.report.id, 'html'));
    writeFileSync(join(outDir, 'report.junit.xml'), await control.reportFile(r.report.id, 'xml'));
    out(summarize(r).replace(r.links.page, `${outDir}/report.html`));
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdownSummary(r));
    if (code !== 0) {
      err(`Your command exited with code ${code}.`);
      return code;
    }
    if (failOn !== 'none' && !r.ok) {
      err(`Failed rules: ${r.failed.join(', ')}`);
      return 1;
    }
    return 0;
  } finally {
    await sb.close();
  }
}

async function report(
  argv: string[],
  out: (s: string) => void,
  err: (s: string) => void,
): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      url: { type: 'string' },
      session: { type: 'string' },
      token: { type: 'string' },
      format: { type: 'string' },
      output: { type: 'string', short: 'o' },
      'fail-on': { type: 'string' },
    },
    strict: true,
    allowPositionals: false,
  });
  const format = (values.format ?? 'text') as string;
  if (!['text', 'json', 'html', 'junit'].includes(format))
    throw new UsageError('--format must be text, json, html or junit');
  const session = values.session ?? process.env.ANCHOR_SANDBOX_SESSION;
  const token = values.token ?? process.env.ANCHOR_SANDBOX_TOKEN;
  const control = new ControlClient(
    values.url ?? process.env.ANCHOR_SANDBOX_URL ?? 'http://localhost:8000',
    {
      ...(session ? { session } : {}),
      ...(token ? { token } : {}),
    },
  );
  const failOn = failOnList(values['fail-on']);
  const r = await control.report(failOn && failOn !== 'none' ? { failOn } : {});
  const body =
    format === 'json'
      ? JSON.stringify(r.report, null, 2) + '\n'
      : format === 'html'
        ? await control.reportFile(r.report.id, 'html')
        : format === 'junit'
          ? await control.reportFile(r.report.id, 'xml')
          : summarize(r) + '\n';
  if (values.output) {
    writeFileSync(values.output, body);
    out(`wrote ${values.output} (${r.links.page})`);
  } else out(body.trimEnd());
  if (failOn !== 'none' && !r.ok) {
    err(`Failed rules: ${r.failed.join(', ')}`);
    return 1;
  }
  return 0;
}

/** Entry point; returns the process exit code. */
export async function main(
  argv: string[],
  out: (s: string) => void = (s) => console.log(s),
  err: (s: string) => void = (s) => console.error(s),
): Promise<number> {
  const [cmd, ...rest] = argv;
  try {
    if (cmd === 'start' || cmd === 'run' || cmd === 'report') loadDotEnv();
    switch (cmd) {
      case 'start':
        return await start(rest, out);
      case 'run':
        return await run(rest, out, err);
      case 'report':
        return await report(rest, out, err);
      case '--version':
      case '-v':
        out(VERSION);
        return 0;
      case undefined:
      case 'help':
      case '--help':
      case '-h':
        out(HELP);
        return 0;
      default:
        err(`unknown command "${cmd}"\n`);
        err(HELP);
        return 2;
    }
  } catch (e) {
    const usage =
      e instanceof UsageError || (e as { code?: string }).code?.startsWith('ERR_PARSE_ARGS');
    err(`anchor-sandbox: ${(e as Error).message}`);
    return usage ? 2 : 1;
  }
}
