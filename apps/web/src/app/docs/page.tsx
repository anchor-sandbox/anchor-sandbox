'use client';
import { Card, Mono } from '@/components/ui';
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
  const { data: sc } = useApi<{ scenarios: Scenario[] }>('/control/scenarios');
  const { data: rules } = useApi<{ rules: RuleInfo[] }>('/control/rules');
  const magic = (sc?.scenarios ?? []).filter((s) => s.magicAmount);
  return (
    <main className="mx-auto max-w-4xl space-y-4 px-4 py-8">
      <h1 className="text-2xl font-bold">Docs</h1>
      <Card title="Connect a wallet">
        <div className="space-y-2 text-sm text-gray-700">
          <p>
            Use <Mono>{info?.home_domain ?? 'the sandbox host'}</Mono> as the anchor&apos;s home
            domain. The wallet reads <Mono>/.well-known/stellar.toml</Mono>, logs in with SEP-10 (or
            SEP-45 for a contract account), and starts a SEP-24 transfer. The asset is{' '}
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
      <Card title="SEP endpoints">
        <Table rows={ENDPOINTS} />
      </Card>
      <Card title="Control API">
        <p className="mb-2 text-sm text-gray-700">
          The inspector uses this API; scripts and CI can too. On the hosted demo send{' '}
          <Mono>X-Sandbox-Session</Mono> and <Mono>X-Sandbox-Token</Mono> from{' '}
          <Mono>POST /control/sessions</Mono>.
        </p>
        <Table rows={CONTROL} />
      </Card>
      <Card title="Magic amounts">
        <p className="mb-2 text-sm text-gray-700">
          Start a transfer for exactly one of these amounts to use that scenario for that
          transaction only.
        </p>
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
      <Card title="Grading rules">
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
    </main>
  );
}
