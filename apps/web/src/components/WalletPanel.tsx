'use client';
import { useCallback, useState } from 'react';
import type { Info, SessionView } from '@/lib/api';
import { Button, Card, ErrorNote, Mono, explorerTx } from './ui';

type TrustState = Awaited<ReturnType<typeof import('@/lib/wallet').trustlineState>>;

export function WalletPanel({
  info,
  onSession,
}: {
  info: Info;
  onSession: (s: SessionView) => void;
}) {
  const [address, setAddress] = useState<string | undefined>();
  const [trust, setTrust] = useState<TrustState | undefined>();
  const [busy, setBusy] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [lastTx, setLastTx] = useState<string | undefined>();
  const [claimed, setClaimed] = useState(false);

  const refreshTrust = useCallback(
    async (addr: string) => {
      if (info.mode !== 'testnet') return;
      const w = await import('@/lib/wallet');
      setTrust(await w.trustlineState(info, addr));
    },
    [info],
  );

  async function step(name: string, fn: () => Promise<void>) {
    setBusy(name);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  }

  const connect = () =>
    step('connect', async () => {
      const w = await import('@/lib/wallet');
      const addr = await w.connectWallet();
      setAddress(addr);
      setClaimed(false);
      await refreshTrust(addr);
    });

  const login = () =>
    step('login', async () => {
      const w = await import('@/lib/wallet');
      onSession(await w.loginAndClaim(info, address!));
      setClaimed(true);
    });

  const fund = () =>
    step('fund', async () => {
      const w = await import('@/lib/wallet');
      await w.fundWithFriendbot(address!);
      await refreshTrust(address!);
    });

  const addTrust = () =>
    step('trust', async () => {
      const w = await import('@/lib/wallet');
      setLastTx(await w.addTrustline(info, address!));
      await refreshTrust(address!);
    });

  const disconnect = () =>
    step('disconnect', async () => {
      const w = await import('@/lib/wallet');
      await w.disconnectWallet();
      setAddress(undefined);
      setTrust(undefined);
      setClaimed(false);
    });

  return (
    <Card title="Your wallet">
      <div className="space-y-3 text-sm">
        <p className="text-gray-700">
          Connect a testnet wallet to log in with SEP-10 and
          {info.hosted
            ? ' attach its account to your private session, so its requests show up here'
            : ' check its SBX trustline'}
          . Contract (C...) wallets log in with SEP-45 from your own code.
        </p>
        {error && <ErrorNote>{error}</ErrorNote>}
        {!address ? (
          <Button onClick={connect} disabled={!!busy}>
            {busy === 'connect' ? 'Opening…' : 'Connect wallet'}
          </Button>
        ) : (
          <div className="space-y-3">
            <p>
              Connected: <Mono>{address}</Mono>
            </p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={login} disabled={!!busy}>
                {busy === 'login'
                  ? 'Waiting for signature…'
                  : claimed
                    ? 'Logged in again'
                    : 'Log in with SEP-10'}
              </Button>
              <Button variant="secondary" onClick={disconnect} disabled={!!busy}>
                Disconnect
              </Button>
            </div>
            {claimed && (
              <p role="status" className="text-emerald-800">
                Logged in. {info.hosted ? 'This account now belongs to your session.' : ''}
              </p>
            )}
            {info.mode === 'testnet' ? (
              <div className="rounded-md border border-gray-200 p-3" data-testid="trustline">
                {!trust && <p className="text-gray-500">Checking the account on testnet…</p>}
                {trust?.state === 'missing_account' && (
                  <div className="space-y-2">
                    <p>This account does not exist on testnet yet.</p>
                    <Button onClick={fund} disabled={!!busy}>
                      {busy === 'fund' ? 'Funding…' : 'Fund with Friendbot (testnet XLM)'}
                    </Button>
                  </div>
                )}
                {trust?.state === 'no_trustline' && (
                  <div className="space-y-2">
                    <p>
                      No trustline for <Mono>{info.asset.code}</Mono> yet. Deposits wait in{' '}
                      <Mono>pending_trust</Mono> until it exists.
                    </p>
                    <Button onClick={addTrust} disabled={!!busy}>
                      {busy === 'trust'
                        ? 'Waiting for signature…'
                        : `Add ${info.asset.code} trustline`}
                    </Button>
                  </div>
                )}
                {trust?.state === 'ok' && (
                  <p>
                    {info.asset.code} trustline present, balance <Mono>{trust.balance}</Mono>.
                  </p>
                )}
                {lastTx && (
                  <p className="mt-2 text-xs">
                    Trustline transaction:{' '}
                    <a className="text-indigo-700 underline" href={explorerTx(lastTx)}>
                      {lastTx}
                    </a>
                  </p>
                )}
              </div>
            ) : (
              <p className="text-gray-500">
                Offline mode: no trustline is needed, every payment is simulated.
              </p>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
