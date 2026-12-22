'use client';
import Link from 'next/link';
import { Card, ErrorNote, Mono, explorerAccount } from '@/components/ui';
import type { Scenario } from '@/lib/api';
import { useApi, useInfo } from '@/lib/hooks';

export default function Home() {
  const { data: info, error } = useInfo();
  const { data: sc } = useApi<{ scenarios: Scenario[] }>('/control/scenarios');
  const toml = info ? `${info.public_url}/.well-known/stellar.toml` : '';
  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
      <div className="space-y-3">
        <h1 className="text-3xl font-bold">A fake anchor that misbehaves on purpose</h1>
        <p className="max-w-3xl text-gray-700">
          AnchorSandbox speaks SEP-1, SEP-10, SEP-45, SEP-12, SEP-24 and SEP-38 like a real deposit
          and withdrawal provider. It settles in its own SBX asset on Stellar testnet, lets you pick
          how it should fail, and grades how your wallet copes.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link
            href="/inspector"
            className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
          >
            Open the inspector
          </Link>
          <Link
            href="/scenarios"
            className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium hover:bg-gray-50"
          >
            Browse {sc ? sc.scenarios.length : ''} scenarios
          </Link>
          <Link
            href="/docs"
            className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium hover:bg-gray-50"
          >
            Read the docs
          </Link>
        </div>
      </div>

      {error && <ErrorNote>Could not reach the sandbox API: {error}</ErrorNote>}

      {info && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="Point your wallet here">
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="text-gray-500">Home domain</dt>
                <dd>
                  <Mono>{info.home_domain}</Mono>
                </dd>
              </div>
              <div>
                <dt className="text-gray-500">stellar.toml</dt>
                <dd>
                  <a className="text-indigo-700 underline" href={toml}>
                    {toml}
                  </a>
                </dd>
              </div>
              <div>
                <dt className="text-gray-500">Network</dt>
                <dd>
                  <Mono>{info.network_passphrase}</Mono>
                </dd>
              </div>
            </dl>
          </Card>
          <Card title="This sandbox">
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="text-gray-500">Mode</dt>
                <dd data-testid="mode">
                  {info.mode === 'testnet'
                    ? 'Testnet: payments are real testnet transactions.'
                    : 'Offline: payments are simulated and every result is labelled as simulated.'}
                  {info.hosted &&
                    ' Hosted demo: your session is private to this browser and deleted after 24 hours.'}
                </dd>
              </div>
              <div>
                <dt className="text-gray-500">Asset</dt>
                <dd>
                  <Mono>{info.asset.id}</Mono>
                </dd>
              </div>
              {info.mode === 'testnet' && (
                <div>
                  <dt className="text-gray-500">SBX contract</dt>
                  <dd>
                    <a
                      className="text-indigo-700 underline"
                      href={explorerAccount(info.asset.contract_id)}
                    >
                      <Mono>{info.asset.contract_id}</Mono>
                    </a>
                  </dd>
                </div>
              )}
              <div>
                <dt className="text-gray-500">SEP-45 web auth contract</dt>
                <dd>
                  {info.web_auth_contract_id ? (
                    info.mode === 'testnet' ? (
                      <a
                        className="text-indigo-700 underline"
                        href={explorerAccount(info.web_auth_contract_id)}
                      >
                        <Mono>{info.web_auth_contract_id}</Mono>
                      </a>
                    ) : (
                      <Mono>{info.web_auth_contract_id}</Mono>
                    )
                  ) : (
                    'Not available: SEP-45 needs testnet mode and the contract Wasm.'
                  )}
                </dd>
              </div>
            </dl>
          </Card>
        </div>
      )}

      <Card title="How it works">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-700">
          <li>
            Pick a scenario in the inspector, for example a payment that arrives late or a quote
            that expires.
          </li>
          <li>Run a deposit or withdrawal from your wallet against this home domain.</li>
          <li>
            Watch every request, status change and payment live, and push transactions forward by
            hand.
          </li>
          <li>
            Create a wallet report: each rule passes or fails with the evidence and the SEP section
            behind it.
          </li>
        </ol>
      </Card>
    </main>
  );
}
