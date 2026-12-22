import { PostgresStore } from './postgres.ts';
import { SqliteStore } from './sqlite.ts';
import type { Store } from './types.ts';

export type { Store, StoredEvent } from './types.ts';
export { SqliteStore, PostgresStore };

export function createStore(databaseUrl: string): Store {
  if (databaseUrl.startsWith('postgres://') || databaseUrl.startsWith('postgresql://'))
    return new PostgresStore(databaseUrl);
  if (databaseUrl === ':memory:') return new SqliteStore(':memory:');
  const path = databaseUrl.startsWith('sqlite:')
    ? databaseUrl.slice('sqlite:'.length)
    : databaseUrl;
  return new SqliteStore(path);
}
