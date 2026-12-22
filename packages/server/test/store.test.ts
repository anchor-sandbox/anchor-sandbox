import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStore, type Store } from '../src/store/index.ts';

// PostgreSQL runs when TEST_DATABASE_URL is set (CI starts a postgres service for it).
const targets: Array<[string, () => string]> = [['sqlite', () => ':memory:']];
if (process.env.TEST_DATABASE_URL) targets.push(['postgres', () => process.env.TEST_DATABASE_URL!]);

describe.each(targets)('%s store', (_name, url) => {
  let store: Store;
  const ns = `t${Date.now()}${Math.floor(Math.random() * 1e6)}`;
  beforeAll(async () => {
    store = createStore(url());
    await store.init();
  });
  afterAll(async () => store.close());

  it('puts, gets, lists newest first and deletes documents', async () => {
    await store.put(`${ns}c`, 'a', 's1', { n: 1 });
    await new Promise((r) => setTimeout(r, 5));
    await store.put(`${ns}c`, 'b', 's1', { n: 2 });
    await store.put(`${ns}c`, 'c', 's2', { n: 3 });
    expect(await store.get(`${ns}c`, 'a')).toEqual({ n: 1 });
    expect(await store.get(`${ns}c`, 'zzz')).toBeUndefined();
    expect(await store.list(`${ns}c`, 's1')).toEqual([{ n: 2 }, { n: 1 }]);
    expect((await store.listAll(`${ns}c`)).map((x) => x.session).sort()).toEqual([
      's1',
      's1',
      's2',
    ]);
    await store.put(`${ns}c`, 'a', 's1', { n: 10 });
    expect(await store.get(`${ns}c`, 'a')).toEqual({ n: 10 });
    await store.delete(`${ns}c`, 'a');
    expect(await store.get(`${ns}c`, 'a')).toBeUndefined();
  });

  it('insertOnce allows each id only once (one-time nonces)', async () => {
    expect(await store.insertOnce(`${ns}n`, 'nonce1', 's', { a: 1 })).toBe(true);
    expect(await store.insertOnce(`${ns}n`, 'nonce1', 's', { a: 2 })).toBe(false);
    expect(await store.get(`${ns}n`, 'nonce1')).toEqual({ a: 1 });
  });

  it('appends events and reads them by sequence, kind and time', async () => {
    const s = `${ns}ev`;
    const a = await store.append(s, 'obs', { i: 1 }, 1000);
    const b = await store.append(s, 'http', { i: 2 }, 2000);
    await store.append(s, 'obs', { i: 3 }, 3000);
    expect(b).toBeGreaterThan(a);
    expect((await store.events(s)).map((e) => e.data)).toEqual([{ i: 1 }, { i: 2 }, { i: 3 }]);
    expect((await store.events(s, { kinds: ['obs'] })).map((e) => e.data)).toEqual([
      { i: 1 },
      { i: 3 },
    ]);
    expect((await store.events(s, { afterSeq: a })).length).toBe(2);
    expect((await store.events(s, { sinceAt: 2500 })).map((e) => e.data)).toEqual([{ i: 3 }]);
    expect((await store.events(s, { limit: 1 })).length).toBe(1);
  });

  it('purges idle sessions with all their data', async () => {
    const old = `${ns}old`;
    const live = `${ns}live`;
    await store.put('sessions', old, old, { id: old });
    await store.put(`${ns}tx`, 'x1', old, { v: 1 });
    await store.append(old, 'obs', { v: 1 });
    await store.put('sessions', live, live, { id: live });
    const removed = await store.purgeSessions(Date.now() + 1000, [live]);
    expect(removed).toContain(old);
    expect(removed).not.toContain(live);
    expect(await store.get('sessions', old)).toBeUndefined();
    expect(await store.get(`${ns}tx`, 'x1')).toBeUndefined();
    expect(await store.events(old)).toEqual([]);
    expect(await store.get('sessions', live)).toEqual({ id: live });
  });
});
