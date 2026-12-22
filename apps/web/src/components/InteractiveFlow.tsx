'use client';
import { useSearchParams } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { api, type TxDetail } from '@/lib/api';
import { Button, ErrorNote, Mono, StatusBadge } from './ui';

interface FieldSpec {
  type: string;
  description: string;
  choices?: string[];
  optional?: boolean;
}

interface View {
  transaction: TxDetail;
  kind: 'deposit' | 'withdrawal';
  step: 'details' | 'more_info' | 'done';
  fields: Record<string, FieldSpec>;
  values: Record<string, string>;
  prefilled: boolean;
  amount: string | null;
  quote: {
    id: string;
    sell_amount: string;
    sell_asset: string;
    buy_amount: string;
    buy_asset: string;
    expires_at: string;
  } | null;
  limits: { min: string; max: string };
  fee: { fixed: string; percent: string };
  asset: { code: string; issuer: string; id: string };
  account: string;
  mode: 'testnet' | 'offline';
  hosted: boolean;
  callback: string | null;
  scenario: string;
  missing?: Record<string, FieldSpec>;
  message?: string;
  closed?: boolean;
}

/** Tell the wallet: SEP-24 postMessage goes to the opener (popup) or the parent (iframe). */
function postToWallet(tx: TxDetail) {
  const target = window.opener ?? (window.parent !== window ? window.parent : null);
  target?.postMessage({ transaction: tx }, '*');
}

export function InteractiveFlow({ kind }: { kind: 'deposit' | 'withdraw' }) {
  const q = useSearchParams();
  const id = q.get('transaction_id') ?? '';
  const token = q.get('token') ?? '';
  const callback = q.get('callback') ?? '';
  const [view, setView] = useState<View | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [amount, setAmount] = useState('');
  const posted = useRef(false);

  useEffect(() => {
    if (!id || !token) return;
    const qs = new URLSearchParams({
      transaction_id: id,
      token,
      opened: '1',
      ...(callback ? { callback } : {}),
    });
    api<View>(`/interactive/api/transaction?${qs}`, { session: false })
      .then((v) => {
        setView(v);
        setValues(v.values);
        setAmount(v.amount ?? '');
      })
      .catch((e: Error) => setError(e.message));
  }, [id, token, callback]);

  // Once the user is done, hand the transaction back to the wallet if it asked for postMessage.
  useEffect(() => {
    if (view?.step === 'done' && view.callback === 'postMessage' && !posted.current) {
      posted.current = true;
      postToWallet(view.transaction);
    }
  }, [view]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const body: Record<string, string> = { transaction_id: id, token, ...values };
      if (!view?.quote) body.amount = amount;
      const next = await api<View>('/interactive/api/submit', {
        method: 'POST',
        body,
        session: false,
      });
      setValues((v) => ({ ...next.values, ...v }));
      setView(next);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    setBusy(true);
    try {
      await api('/interactive/api/closed', {
        method: 'POST',
        body: { transaction_id: id, token },
        session: false,
      });
      const v = await api<View>(
        `/interactive/api/transaction?${new URLSearchParams({ transaction_id: id, token })}`,
        { session: false },
      );
      setView(v);
      if (v.callback === 'postMessage') postToWallet(v.transaction);
      window.close();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const verb = kind === 'deposit' ? 'Deposit' : 'Withdraw';
  return (
    <main className="mx-auto max-w-lg space-y-4 px-4 py-6">
      <h1 className="text-xl font-bold">Sandbox, no real money</h1>
      <p className="text-sm text-gray-700">
        {verb} {view?.asset.code ?? 'SBX'} with AnchorSandbox, a test anchor on Stellar testnet.
        {view?.mode === 'offline' && ' Offline mode: payments are simulated.'}
      </p>
      {(!id || !token) && (
        <ErrorNote>
          This page needs transaction_id and token. Open it from the URL the wallet received from
          SEP-24.
        </ErrorNote>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
      {view && view.step !== 'done' && (
        <form
          onSubmit={submit}
          className="space-y-4 rounded-lg border border-gray-200 bg-white p-4 shadow-sm"
        >
          {view.prefilled && (
            <p
              className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
              data-testid="fake-data-warning"
            >
              These details are fake and filled in for you. This is a public demo: never type real
              personal or bank details here.
            </p>
          )}
          {view.message && (
            <p className="rounded-md bg-sky-50 px-3 py-2 text-sm text-sky-900">{view.message}</p>
          )}
          <p className="text-xs text-gray-500">
            Account <Mono>{view.account}</Mono>
          </p>
          {view.step === 'details' &&
            (view.quote ? (
              <p className="text-sm">
                Quote: sell {view.quote.sell_amount}{' '}
                {view.quote.sell_asset.split(':')[1] ?? view.quote.sell_asset} for{' '}
                {view.quote.buy_amount} {view.quote.buy_asset.split(':')[1] ?? view.quote.buy_asset}
                , valid until {new Date(view.quote.expires_at).toLocaleTimeString()}.
              </p>
            ) : (
              <label className="block text-sm">
                <span className="font-medium">Amount ({view.asset.code})</span>
                <input
                  name="amount"
                  required
                  inputMode="decimal"
                  pattern="[0-9]+(\.[0-9]{1,7})?"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="mt-1 block w-full rounded-md border border-gray-300 px-2 py-1.5"
                />
                <span className="text-xs text-gray-500">
                  Between {view.limits.min} and {view.limits.max}. Fee {view.fee.fixed} +{' '}
                  {view.fee.percent}%.
                </span>
              </label>
            ))}
          {Object.entries(view.fields).map(([name, f]) => (
            <label key={name} className="block text-sm">
              <span className="font-medium">{f.description}</span>
              {view.missing?.[name] && <span className="ml-2 text-xs text-red-700">required</span>}
              <input
                name={name}
                type={f.type === 'date' ? 'date' : name === 'email_address' ? 'email' : 'text'}
                required={!f.optional}
                value={values[name] ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, [name]: e.target.value }))}
                className="mt-1 block w-full rounded-md border border-gray-300 px-2 py-1.5"
              />
            </label>
          ))}
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              {busy ? 'Sending…' : 'Continue'}
            </Button>
            <Button variant="secondary" onClick={cancel} disabled={busy}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {view?.step === 'done' && (
        <div
          className="space-y-2 rounded-lg border border-gray-200 bg-white p-4 text-sm shadow-sm"
          data-testid="interactive-done"
        >
          <p>
            Status: <StatusBadge status={view.transaction.status} />
          </p>
          {view.transaction.message && <p>{view.transaction.message}</p>}
          {view.transaction.status === 'pending_user_transfer_start' &&
            view.transaction.withdraw_anchor_account && (
              <p>
                Your wallet will now send {view.transaction.amount_in} {view.asset.code} to{' '}
                <Mono>{view.transaction.withdraw_anchor_account}</Mono>
                {view.transaction.withdraw_memo && (
                  <>
                    {' '}
                    with memo <Mono>{view.transaction.withdraw_memo}</Mono>
                  </>
                )}
                .
              </p>
            )}
          <p className="text-gray-600">
            {view.callback === 'postMessage'
              ? 'Your wallet has been told. You can close this window.'
              : view.callback
                ? 'The sandbox sent the transaction to your wallet’s callback URL. You can close this window.'
                : 'Go back to your wallet to follow the transaction.'}
          </p>
          <Button variant="secondary" onClick={() => window.close()}>
            Close window
          </Button>
        </div>
      )}
    </main>
  );
}
