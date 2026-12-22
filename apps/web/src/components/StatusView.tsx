'use client';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, type TxDetail } from '@/lib/api';
import { ErrorNote, Mono, StatusBadge, explorerTx } from './ui';

const FINAL = new Set([
  'completed',
  'refunded',
  'expired',
  'error',
  'no_market',
  'too_small',
  'too_large',
]);

interface StatusResponse {
  transaction: Omit<TxDetail, 'sandbox'>;
  asset: { code: string };
  mode: 'testnet' | 'offline';
  status_description: string;
}

/** The page behind more_info_url: the transaction's status, refreshed until it is final. */
export function StatusView() {
  const id = useSearchParams().get('transaction_id') ?? '';
  const [data, setData] = useState<StatusResponse | undefined>();
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    if (!id) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let live = true;
    const load = () =>
      api<StatusResponse>(`/interactive/api/status?transaction_id=${encodeURIComponent(id)}`, {
        session: false,
      })
        .then((d) => {
          if (!live) return;
          setData(d);
          setError(undefined);
          if (!FINAL.has(d.transaction.status)) timer = setTimeout(load, 5000);
        })
        .catch((e: Error) => live && setError(e.message));
    load();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [id]);

  const t = data?.transaction;
  return (
    <main className="mx-auto max-w-lg space-y-4 px-4 py-6">
      <h1 className="text-xl font-bold">Sandbox, no real money</h1>
      {!id && <ErrorNote>This page needs a transaction_id.</ErrorNote>}
      {error && <ErrorNote>{error}</ErrorNote>}
      {id && !data && !error && <p className="text-sm text-gray-500">Loading the transaction…</p>}
      {t && data && (
        <div
          className="space-y-2 rounded-lg border border-gray-200 bg-white p-4 text-sm shadow-sm"
          data-testid="status-view"
        >
          <p>
            {t.kind === 'deposit' ? 'Deposit' : 'Withdrawal'} <Mono>{t.id}</Mono>
          </p>
          <p>
            Status: <StatusBadge status={t.status} />{' '}
            <span className="text-gray-600">{data.status_description}</span>
          </p>
          {t.message && <p>{t.message}</p>}
          {t.amount_in && (
            <p>
              Amount in {t.amount_in}
              {t.amount_out && <>, out {t.amount_out}</>}
              {t.amount_fee && <>, fee {t.amount_fee}</>}.
            </p>
          )}
          {t.status === 'pending_user_transfer_start' && t.withdraw_anchor_account && (
            <p>
              Send {t.amount_in} {data.asset.code} to <Mono>{t.withdraw_anchor_account}</Mono>
              {t.withdraw_memo && (
                <>
                  {' '}
                  with memo <Mono>{t.withdraw_memo}</Mono>
                </>
              )}
              .
            </p>
          )}
          {t.stellar_transaction_id &&
            (data.mode === 'testnet' ? (
              <p>
                Stellar transaction:{' '}
                <a
                  className="text-indigo-700 underline"
                  href={explorerTx(t.stellar_transaction_id)}
                >
                  <Mono>{t.stellar_transaction_id}</Mono>
                </a>
              </p>
            ) : (
              <p>
                Stellar transaction <Mono>{t.stellar_transaction_id}</Mono> (simulated).
              </p>
            ))}
          {!FINAL.has(t.status) && (
            <p className="text-xs text-gray-500">This page refreshes every 5 seconds.</p>
          )}
        </div>
      )}
    </main>
  );
}
