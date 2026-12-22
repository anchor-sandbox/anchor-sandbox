/** A small document store: JSON documents in collections, plus an append-only event log. */
export interface StoredEvent<T = unknown> {
  seq: number;
  session: string;
  at: number;
  kind: string;
  data: T;
}

export interface Store {
  readonly kind: 'sqlite' | 'postgres';
  init(): Promise<void>;
  close(): Promise<void>;
  put<T>(collection: string, id: string, session: string, doc: T): Promise<void>;
  get<T>(collection: string, id: string): Promise<T | undefined>;
  /** Documents of a collection in a session, newest first. */
  list<T>(collection: string, session: string, limit?: number): Promise<T[]>;
  /** Documents of a collection across all sessions, newest first. Used by background workers. */
  listAll<T>(collection: string, limit?: number): Promise<Array<{ session: string; doc: T }>>;
  delete(collection: string, id: string): Promise<void>;
  /** Insert only if absent. Returns false if the id already existed (used for one-time nonces). */
  insertOnce<T>(collection: string, id: string, session: string, doc: T): Promise<boolean>;
  append<T>(session: string, kind: string, data: T, at?: number): Promise<number>;
  events<T>(
    session: string,
    opts?: { afterSeq?: number; kinds?: string[]; limit?: number; sinceAt?: number },
  ): Promise<Array<StoredEvent<T>>>;
  /** Delete every document and event of sessions last used before `cutoff` (ms). Returns sessions removed. */
  purgeSessions(cutoff: number, keep?: string[]): Promise<string[]>;
}
