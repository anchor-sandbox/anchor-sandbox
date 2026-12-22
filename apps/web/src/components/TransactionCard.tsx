'use client';
import { MuxedAccount } from '@stellar/stellar-sdk';
import { useState } from 'react';
import { api, type Info, type TxDetail } from '@/lib/api';
import { Button, ErrorNote, Mono, Shorten, StatusBadge, explorerTx } from './ui';

function memoFor(tx: TxDetail): { memo?: string; memo_type?: string; muxed_id?: string } {
  const to = tx.withdraw_anchor_account ?? '';
  if (to.startsWith('M')) return { muxed_id: MuxedAccount.fromAddress(to, '0').id() };
  return tx.withdraw_memo ? { memo: tx.withdraw_memo, memo_type: 'id' } : {};
}

export function TransactionCard({
  tx,
  info,
  onChange,
}: {
  tx: TxDetail;
  info: Info;
  onChange: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [message, setMessage] = useState('');

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      onChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const advance = (status: string) =>
    run(() =>
      api(`/control/transactions/${tx.id}/advance`, {
        method: 'POST',
        body: { status, ...(message.trim() ? { message: message.trim() } : {}) },
      }),
    );

  const simulatePayment = () =>
    run(() =>
      api('/control/payments', {
        method: 'POST',
        body: { from: tx.sandbox.account, amount: tx.amount_in, ...memoFor(tx) },
      }),
    );

  const canSimulate =
    info.mode === 'offline' &&
    tx.kind === 'withdrawal' &&
    tx.status === 'pending_user_transfer_start' &&
    tx.sandbox.payments.length === 0 &&
    !!tx.amount_in;

  return (
    <article
      className="rounded-md border border-gray-200 bg-white"
      data-testid="transaction"
      data-status={tx.status}
    >
      <button
        className="flex w-full flex-wrap items-center gap-3 px-3 py-2 text-left text-sm"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <StatusBadge status={tx.status} />
        <span className="font-medium">{tx.kind}</span>
        {tx.amount_in && <span>{tx.amount_in} in</span>}
        <span className="text-gray-500">
          scenario <Mono>{tx.sandbox.scenario}</Mono>
        </span>
        <span className="ml-auto text-xs text-gray-500">
          <Shorten value={tx.id} /> · {new Date(tx.started_at).toLocaleTimeString()}
        </span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-gray-100 px-3 py-3 text-sm">
          {error && <ErrorNote>{error}</ErrorNote>}
          <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
            <div>
              <dt className="inline text-gray-500">Account </dt>
              <dd className="inline">
                <Shorten value={tx.sandbox.account} />
              </dd>
            </div>
            {tx.amount_out && (
              <div>
                <dt className="inline text-gray-500">Out / fee </dt>
                <dd className="inline">
                  {tx.amount_out} / {tx.amount_fee}
                </dd>
              </div>
            )}
            {tx.withdraw_anchor_account && (
              <div className="sm:col-span-2">
                <dt className="inline text-gray-500">Pay to </dt>
                <dd className="inline">
                  <Mono>{tx.withdraw_anchor_account}</Mono>
                  {tx.withdraw_memo && (
                    <>
                      {' '}
                      memo (id) <Mono>{tx.withdraw_memo}</Mono>
                    </>
                  )}
                </dd>
              </div>
            )}
            {tx.message && (
              <div className="sm:col-span-2">
                <dt className="inline text-gray-500">Message </dt>
                <dd className="inline">{tx.message}</dd>
              </div>
            )}
            {tx.sandbox.next && (
              <div className="sm:col-span-2">
                <dt className="inline text-gray-500">Next step </dt>
                <dd className="inline">
                  <Mono>{tx.sandbox.next.step}</Mono> at{' '}
                  {new Date(tx.sandbox.next.at).toLocaleTimeString()}
                </dd>
              </div>
            )}
          </dl>

          <div>
            <h3 className="mb-1 font-medium">Timeline</h3>
            <ol className="space-y-1">
              {tx.sandbox.timeline.map((t, i) => (
                <li key={i} className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-gray-500">
                    {new Date(t.at).toLocaleTimeString()}
                  </span>
                  <StatusBadge status={t.to} />
                  <span className="text-xs text-gray-500">by {t.by}</span>
                  {t.message && <span className="text-xs">{t.message}</span>}
                </li>
              ))}
            </ol>
          </div>

          {tx.sandbox.payments.length > 0 && (
            <div>
              <h3 className="mb-1 font-medium">Payments received</h3>
              <ul className="space-y-1">
                {tx.sandbox.payments.map((p) => (
                  <li key={p.hash}>
                    {p.amount} SBX from <Shorten value={p.from} />{' '}
                    {p.simulated ? (
                      <span className="text-gray-500">(simulated)</span>
                    ) : (
                      <a href={explorerTx(p.hash)} className="text-indigo-700 underline">
                        <Shorten value={p.hash} />
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {tx.stellar_transaction_id &&
            !tx.sandbox.payments.some((p) => p.hash === tx.stellar_transaction_id) && (
              <p>
                Stellar transaction:{' '}
                {info.mode === 'testnet' ? (
                  <a
                    href={explorerTx(tx.stellar_transaction_id)}
                    className="text-indigo-700 underline"
                  >
                    <Shorten value={tx.stellar_transaction_id} />
                  </a>
                ) : (
                  <>
                    <Shorten value={tx.stellar_transaction_id} />{' '}
                    <span className="text-gray-500">(simulated)</span>
                  </>
                )}
              </p>
            )}

          <div className="space-y-2">
            <h3 className="font-medium">Move it by hand</h3>
            {tx.sandbox.allowed_next_statuses.length === 0 ? (
              <p className="text-gray-500">This status is final.</p>
            ) : (
              <>
                <label className="block text-gray-600">
                  Message shown to the wallet (optional)
                  <input
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    className="mt-1 w-full rounded-md border border-gray-300 px-2 py-1 text-sm"
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  {tx.sandbox.allowed_next_statuses.map((s) => (
                    <Button key={s} variant="secondary" disabled={busy} onClick={() => advance(s)}>
                      → {s}
                    </Button>
                  ))}
                </div>
              </>
            )}
            {canSimulate && (
              <Button disabled={busy} onClick={simulatePayment}>
                Simulate the wallet&apos;s payment ({tx.amount_in} SBX)
              </Button>
            )}
          </div>
          <p className="text-xs text-gray-500">
            Interactive page:{' '}
            <a
              href={tx.sandbox.interactive_url}
              className="text-indigo-700 underline"
              target="_blank"
              rel="noreferrer"
            >
              open
            </a>
          </p>
        </div>
      )}
    </article>
  );
}
