import { describe, expect, it } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';
import { offlineSandbox, wallet } from './helpers.ts';

/** The hosted demo's safeguards: private sessions, per-address rate limit, capped SBX. */
function hosted(limits: { requestsPerMinute?: number; maxSbxPerSession?: string }) {
  return offlineSandbox({
    hosted: true,
    publicUrl: 'https://localhost:8000',
    timeScale: 0,
    limits,
  });
}

describe('hosted demo', () => {
  it('limits requests per address with 429 and Retry-After', async () => {
    const sb = await hosted({ requestsPerMinute: 5 });
    try {
      const get = (ip: string) => sb.app.inject({ url: '/sep24/info', remoteAddress: ip });
      for (let i = 0; i < 5; i++) expect((await get('203.0.113.7')).statusCode).toBe(200);
      const limited = await get('203.0.113.7');
      expect(limited.statusCode).toBe(429);
      expect(limited.headers['retry-after']).toBe('60');
      expect(limited.json().error).toMatch(/Too many requests/);
      expect((await get('203.0.113.8')).statusCode).toBe(200);
    } finally {
      await sb.close();
    }
  });

  it('caps the SBX a session is given and keeps sessions apart', async () => {
    const sb = await hosted({ maxSbxPerSession: '15' });
    try {
      const make = async () =>
        (await sb.app.inject({ method: 'POST', url: '/control/sessions' })).json();
      const a = await make();
      const b = await make();
      expect(a.id).not.toBe(b.id);
      expect(a.token).toBeTruthy();

      const signer = Keypair.random();
      const w = wallet(sb, { signer });
      const claimed = await sb.app.inject({
        method: 'POST',
        url: '/control/session/accounts',
        headers: {
          authorization: `Bearer ${await w.authToken()}`,
          'x-sandbox-session': a.id,
          'x-sandbox-token': a.token,
        },
      });
      expect(claimed.statusCode).toBe(200);

      const first = await w.deposit({ amount: '10', timeoutMs: 10_000 });
      expect(first.transaction.status).toBe('completed');
      const second = await w.deposit({ amount: '10', timeoutMs: 10_000 });
      expect(second.transaction.status).toBe('error');
      expect(second.transaction.message).toMatch(/at most 15 SBX per session/);

      // Session A sees its transfers; session B sees none; no token, no access.
      const list = (s: { id: string; token: string }) =>
        sb.app.inject({
          url: '/control/transactions',
          headers: { 'x-sandbox-session': s.id, 'x-sandbox-token': s.token },
        });
      expect((await list(a)).json().transactions).toHaveLength(2);
      expect((await list(b)).json().transactions).toHaveLength(0);
      expect((await list({ id: a.id, token: 'wrong' })).statusCode).toBe(401);
    } finally {
      await sb.close();
    }
  });
});

describe('hosted demo behind a proxy', () => {
  it('limits by the address the edge proxy saw, not a forged X-Forwarded-For', async () => {
    const sb = await hosted({ requestsPerMinute: 3 });
    try {
      const get = (forwarded: string) =>
        sb.app.inject({
          url: '/sep24/info',
          remoteAddress: '10.0.0.1', // the platform's edge proxy
          headers: { 'x-forwarded-for': forwarded },
        });
      // The same visitor forges a new leftmost address on every request.
      for (let i = 0; i < 3; i++)
        expect((await get(`198.51.100.${i}, 203.0.113.9`)).statusCode).toBe(200);
      expect((await get('198.51.100.99, 203.0.113.9')).statusCode).toBe(429);
      // Another visitor behind the same edge is not affected.
      expect((await get('203.0.113.10')).statusCode).toBe(200);
    } finally {
      await sb.close();
    }
  });
});
