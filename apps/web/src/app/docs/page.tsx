'use client';
import type { ReactNode } from 'react';
import { Card, ErrorNote, Mono } from '@/components/ui';
import type { RuleInfo, Scenario } from '@/lib/api';
import { useApi, useInfo } from '@/lib/hooks';

const ENDPOINTS: Array<[string, string, string]> = [
  [
    'GET',
    '/.well-known/stellar.toml',
    'SEP-1: signing key, endpoints, SBX currency, web auth contract.',
  ],
  ['GET POST', '/auth', 'SEP-10 challenge and token for G... accounts.'],
  [
    'GET POST',
    '/auth/contracts',
    'SEP-45 challenge and token for C... contract accounts (testnet mode).',
  ],
  ['GET PUT DELETE', '/sep12/customer', 'SEP-12 customer details, with a callback endpoint.'],
  ['GET', '/sep24/info', 'SEP-24 assets, limits and fees.'],
  [
    'POST',
    '/sep24/transactions/deposit/interactive',
    'Start a deposit; returns the hosted interactive URL.',
  ],
  [
    'POST',
    '/sep24/transactions/withdraw/interactive',
    'Start a withdrawal; returns the hosted interactive URL.',
  ],
  ['GET', '/sep24/transaction, /sep24/transactions', 'Read one transaction or list them.'],
  ['GET', '/interactive/status?transaction_id=', "The more_info_url page: a transaction's status."],
  [
    'GET POST',
    '/sep38/info, /prices, /price, /quote',
    'SEP-38 prices and firm quotes, usable with SEP-24.',
  ],
];

const CONTROL: Array<[string, string, string]> = [
  ['GET', '/control/info', 'Mode, keys, asset, web auth contract, status descriptions.'],
  [
    'GET',
    '/control/scenarios',
    'Every scenario with its behaviour, magic amount and graded rules.',
  ],
  ['PUT', '/control/scenario', 'Select a scenario: {"scenario": "...", "time_scale": 0.1}.'],
  ['POST', '/control/sessions', 'Hosted demo: create a private session (returns id and token).'],
  [
    'GET',
    '/control/transactions[/:id]',
    'Transactions with timeline, payments and allowed next statuses.',
  ],
  [
    'POST',
    '/control/transactions/:id/advance',
    'Move a transaction by hand: {"status": "...", "message": "..."}.',
  ],
  ['POST', '/control/payments', 'Offline mode: simulate the wallet paying a withdrawal.'],
  [
    'GET',
    '/control/events, /control/events/stream',
    'Every request, observation and note; live as server-sent events.',
  ],
  [
    'POST',
    '/control/runs',
    'Start a new run: the next report grades only what happens after this.',
  ],
  [
    'POST',
    '/control/reports',
    'Grade the run: {"fail_on": ["rule.id"]} limits which failures count.',
  ],
  ['GET', '/api/reports/:id(.json|.html|.xml)', 'A report as JSON, HTML or JUnit XML.'],
];

const SEPS: Array<[string, string, string]> = [
  [
    'SEP-1',
    '2.7.0',
    'stellar.toml with signing key, endpoints, SBX currency and WEB_AUTH_CONTRACT_ID.',
  ],
  [
    'SEP-10',
    '3.4.1',
    'Challenge and token for G... and M... accounts, memos, client domains, multisig.',
  ],
  [
    'SEP-45',
    '0.1.1',
    'Challenge and token for C... contract accounts through the deployed web auth contract (testnet mode).',
  ],
  [
    'SEP-12',
    '1.15.0',
    'Customer PUT, GET and DELETE, status callbacks, the needs_info and rejected flows.',
  ],
  [
    'SEP-24',
    '3.8.0',
    'Interactive deposit and withdrawal, hosted pages, postMessage, callbacks, history.',
  ],
  ['SEP-38', '2.5.1', 'Prices and firm quotes for the sep24 context, with expiry.'],
];

const ACTION_YAML = `- uses: actions/setup-node@v4
  with:
    node-version: 22
- uses: <owner>/anchor-sandbox/action@v0
  with:
    command: npm test
    fail-on: sep24.withdraw_exact_memo_and_account,sep24.single_payment
- uses: actions/upload-artifact@v4
  if: always()
  with:
    name: anchor-sandbox-report
    path: anchor-sandbox-report`;

const VITEST = `import { afterAll, beforeAll, expect, it } from 'vitest';
import { assertNoFailedRules, startSandbox, type RunningSandbox } from 'anchor-sandbox';

let sandbox: RunningSandbox;
beforeAll(async () => {
  sandbox = await startSandbox(); // offline, in memory, on a free port
});
afterAll(() => sandbox.close());

it('withdraws exactly as the anchor asks', async () => {
  await sandbox.control.setScenario('successful_withdrawal', 0.1);
  await myWallet.withdraw({ homeDomain: sandbox.homeDomain, amount: '25' }); // your code
  const { report } = await sandbox.control.report();
  assertNoFailedRules(report, ['sep24.withdraw_exact_amount']);
});`;

const CLONE = `pnpm install
pnpm --filter @anchor-sandbox/web build
stellar contract build   # optional: enables SEP-45
pnpm dev                 # or: pnpm dev --offline --port 8000`;

const DOCKER = `docker build -t anchor-sandbox .
docker run --rm -p 8000:8000 -v anchor-sandbox:/data anchor-sandbox start`;

const TOML = `# anchor-sandbox.toml, read from the current directory
offline = true
port = 8000
scenario = "stuck_pending"
time_scale = 0.1`;

function Code({ children }: { children: ReactNode }) {
  return (
    <pre className="overflow-x-auto rounded bg-gray-900 p-3 text-xs leading-relaxed text-gray-100">
      <code>{children}</code>
    </pre>
  );
}

const SECTIONS: Array<[string, string]> = [
  ['quick-start', 'Quick start'],
  ['connect', 'Connect a wallet'],
  ['ci', 'CI guide'],
  ['coverage', 'SEP coverage'],
  ['endpoints', 'SEP endpoints'],
  ['control', 'Control API'],
  ['magic', 'Magic amounts'],
  ['rules', 'Grading rules'],
];

function Table({ rows }: { rows: Array<[string, string, string]> }) {
  return (
    <table className="w-full text-left text-sm">
      <tbody>
        {rows.map(([m, p, d]) => (
          <tr key={p} className="border-t border-gray-100 align-top">
            <td className="py-1.5 pr-3 font-mono text-xs whitespace-nowrap text-gray-500">{m}</td>
            <td className="py-1.5 pr-3">
              <Mono>{p}</Mono>
            </td>
            <td className="py-1.5">{d}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function DocsPage() {
  const { data: info } = useInfo();
  const {
    data: sc,
    error: scError,
    loading: scLoading,
  } = useApi<{ scenarios: Scenario[] }>('/control/scenarios');
  const {
    data: rules,
    error: rulesError,
    loading: rulesLoading,
  } = useApi<{ rules: RuleInfo[] }>('/control/rules');
  const magic = (sc?.scenarios ?? []).filter((s) => s.magicAmount);
  return (
    <main className="mx-auto max-w-4xl space-y-4 px-4 py-8">
      <h1 className="text-2xl font-bold">Docs</h1>
      <nav aria-label="On this page" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {SECTIONS.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="text-indigo-700 underline">
            {label}
          </a>
        ))}
      </nav>
      <section id="quick-start">
        <Card title="Quick start">
          <div className="space-y-3 text-sm text-gray-700">
            <p>Needs Node.js 22.18 or newer and pnpm 10. From a clone of the repository:</p>
            <Code>{CLONE}</Code>
            <p>
              In testnet mode this funds new keys with Friendbot, issues the SBX asset, deploys the
              web auth contract and prints the home domain to give your wallet. Without{' '}
              <Mono>stellar contract build</Mono> (Rust and the Stellar CLI) everything works except
              SEP-45 logins for contract accounts. Add <Mono>--offline</Mono> to skip the network
              (payments are simulated and labelled so), <Mono>--scenario stuck_pending</Mono> to
              start in a scenario, and <Mono>--time-scale 0.1</Mono> to make it ten times faster.
              Keys and the SQLite database live in <Mono>~/.anchor-sandbox</Mono>.
            </p>
            <p>Or build and run the Docker image, which includes the contracts:</p>
            <Code>{DOCKER}</Code>
            <p>
              Options can also come from <Mono>anchor-sandbox.toml</Mono>. Unknown keys are refused,
              and there is no network key: the sandbox only runs on testnet.
            </p>
            <Code>{TOML}</Code>
          </div>
        </Card>
      </section>
      <section id="connect">
        <Card title="Connect a wallet">
          <div className="space-y-2 text-sm text-gray-700">
            <p>
              Use <Mono>{info?.home_domain ?? 'the sandbox host'}</Mono> as the anchor&apos;s home
              domain. The wallet reads <Mono>/.well-known/stellar.toml</Mono>, logs in with SEP-10
              (or SEP-45 for a contract account), and starts a SEP-24 transfer. The asset is{' '}
              <Mono>{info?.asset.id ?? 'SBX'}</Mono>.
            </p>
            <p>
              In testnet mode deposits are paid in real testnet SBX and withdrawals must be paid on
              testnet to the destination and memo the transaction shows. A contract wallet pays the
              muxed <Mono>M...</Mono> address it is given, with no memo. In offline mode nothing
              touches the network and every payment is labelled simulated.
            </p>
            <p>
              Only Stellar testnet is supported. The sandbox refuses to start on the public network.
            </p>
          </div>
        </Card>
      </section>
      <section id="ci">
        <Card title="CI guide">
          <div className="space-y-3 text-sm text-gray-700">
            <p>
              <Mono>anchor-sandbox run -- &lt;command&gt;</Mono> starts a sandbox, runs your
              wallet&apos;s tests with <Mono>ANCHOR_SANDBOX_URL</Mono>,{' '}
              <Mono>ANCHOR_SANDBOX_HOME_DOMAIN</Mono> and <Mono>ANCHOR_SANDBOX_CONTROL_URL</Mono>{' '}
              set, grades what the wallet did and writes <Mono>report.json</Mono>,{' '}
              <Mono>report.html</Mono> and <Mono>report.junit.xml</Mono>. It fails when the tests
              fail or when a rule fails; <Mono>--fail-on</Mono> picks the rules that count.
            </p>
            <Code>anchor-sandbox run --offline --fail-on sep24.single_payment -- npm test</Code>
            <p>
              From a clone, <Mono>node packages/cli/src/bin.ts</Mono> is the same command. The npm
              package is not published yet: <Mono>pnpm --filter anchor-sandbox pack</Mono> after{' '}
              <Mono>pnpm build</Mono> makes a tarball that the action&apos;s <Mono>package</Mono>{' '}
              input accepts, as this repository&apos;s own CI does.
            </p>
            <p>
              In GitHub Actions the action does the same and adds a summary table to the job.
              Replace <Mono>&lt;owner&gt;</Mono> with the organisation that hosts the repository:
            </p>
            <Code>{ACTION_YAML}</Code>
            <p>Inside Vitest, start a sandbox per test file and check the report in a test:</p>
            <Code>{VITEST}</Code>
            <p>
              A rule whose scenario your tests never ran is reported as not tested, never as a
              failure.
            </p>
          </div>
        </Card>
      </section>
      <section id="coverage">
        <Card title="SEP coverage">
          <table className="w-full text-left text-sm">
            <tbody>
              {SEPS.map(([sep, version, what]) => (
                <tr key={sep} className="border-t border-gray-100 align-top">
                  <td className="py-1.5 pr-3 font-medium whitespace-nowrap">{sep}</td>
                  <td className="py-1.5 pr-3 font-mono text-xs whitespace-nowrap text-gray-500">
                    {version}
                  </td>
                  <td className="py-1.5">{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-sm text-gray-700">
            SDF&apos;s <Mono>stellar-anchor-tests</Mono> 0.6.22 passes all 71 checks for SEP-1,
            SEP-10, SEP-12 and SEP-24 against a testnet sandbox. Its SEP-38 checks need the sep6 or
            sep31 context, which AnchorSandbox does not offer, so 9 of 18 fail there. SEP-6 and
            SEP-31 are not part of AnchorSandbox yet. The repository&apos;s{' '}
            <Mono>docs/SEP_COVERAGE.md</Mono> lists every check.
          </p>
        </Card>
      </section>
      <section id="endpoints">
        <Card title="SEP endpoints">
          <Table rows={ENDPOINTS} />
        </Card>
      </section>
      <section id="control">
        <Card title="Control API">
          <p className="mb-2 text-sm text-gray-700">
            The inspector uses this API; scripts and CI can too. On the hosted demo send{' '}
            <Mono>X-Sandbox-Session</Mono> and <Mono>X-Sandbox-Token</Mono> from{' '}
            <Mono>POST /control/sessions</Mono>.
          </p>
          <Table rows={CONTROL} />
        </Card>
      </section>
      <section id="magic">
        <Card title="Magic amounts">
          <p className="mb-2 text-sm text-gray-700">
            Start a transfer for exactly one of these amounts to use that scenario for that
            transaction only.
          </p>
          {scError && <ErrorNote>Could not load scenarios: {scError}</ErrorNote>}
          {scLoading && <p className="text-sm text-gray-500">Loading scenarios…</p>}
          <table className="w-full text-left text-sm">
            <tbody>
              {magic.map((s) => (
                <tr key={s.id} className="border-t border-gray-100">
                  <td className="py-1 pr-3">
                    <Mono>{s.magicAmount}</Mono>
                  </td>
                  <td className="py-1 pr-3">
                    <Mono>{s.id}</Mono>
                  </td>
                  <td className="py-1">{s.title}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </section>
      <section id="rules">
        <Card title="Grading rules">
          {rulesError && <ErrorNote>Could not load rules: {rulesError}</ErrorNote>}
          {rulesLoading && <p className="text-sm text-gray-500">Loading rules…</p>}
          <ul className="space-y-2 text-sm">
            {(rules?.rules ?? []).map((r) => (
              <li key={r.id}>
                <Mono>{r.id}</Mono> <span className="font-medium">{r.title}</span>
                {!r.observable && <span className="text-gray-500"> (checked by hand)</span>}
                <br />
                <span className="text-gray-700">{r.description}</span>{' '}
                <a href={r.standard.url} className="text-indigo-700 underline">
                  {r.standard.sep}: {r.standard.section}
                </a>
              </li>
            ))}
          </ul>
        </Card>
      </section>
    </main>
  );
}
