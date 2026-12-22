import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import type { Store, StoredEvent } from './types.ts';

type Row = Record<string, unknown>;

async function loadSqlite(): Promise<typeof import('node:sqlite')> {
  // node:sqlite prints an ExperimentalWarning on first load in Node 22/24; silence only that one.
  const original = process.emitWarning;
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    const text = typeof warning === 'string' ? warning : warning.message;
    if (/SQLite is an experimental feature/.test(text)) return;
    return (original as (...a: unknown[]) => void).call(process, warning, ...rest);
  }) as typeof process.emitWarning;
  try {
    return await import('node:sqlite');
  } finally {
    process.emitWarning = original;
  }
}

export class SqliteStore implements Store {
  readonly kind = 'sqlite' as const;
  private db?: DatabaseSyncType;
  private readonly path: string;

  constructor(path: string) {
    this.path = path;
  }

  private get conn(): DatabaseSyncType {
    if (!this.db) throw new Error('store not initialised');
    return this.db;
  }

  async init(): Promise<void> {
    const { DatabaseSync } = await loadSqlite();
    if (this.path !== ':memory:') mkdirSync(dirname(this.path), { recursive: true });
    this.db = new DatabaseSync(this.path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS docs (
        collection TEXT NOT NULL,
        id TEXT NOT NULL,
        session TEXT NOT NULL,
        data TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (collection, id)
      );
      CREATE INDEX IF NOT EXISTS docs_session ON docs (collection, session, created_at);
      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        session TEXT NOT NULL,
        at INTEGER NOT NULL,
        kind TEXT NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS events_session ON events (session, seq);
    `);
  }

  async close(): Promise<void> {
    this.db?.close();
    this.db = undefined;
  }

  async put<T>(collection: string, id: string, session: string, doc: T): Promise<void> {
    const now = Date.now();
    this.conn
      .prepare(
        `INSERT INTO docs (collection, id, session, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (collection, id) DO UPDATE SET data = excluded.data, session = excluded.session, updated_at = excluded.updated_at`,
      )
      .run(collection, id, session, JSON.stringify(doc), now, now);
  }

  async insertOnce<T>(collection: string, id: string, session: string, doc: T): Promise<boolean> {
    const now = Date.now();
    const r = this.conn
      .prepare(
        `INSERT INTO docs (collection, id, session, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (collection, id) DO NOTHING`,
      )
      .run(collection, id, session, JSON.stringify(doc), now, now);
    return Number(r.changes) === 1;
  }

  async get<T>(collection: string, id: string): Promise<T | undefined> {
    const row = this.conn
      .prepare('SELECT data FROM docs WHERE collection = ? AND id = ?')
      .get(collection, id) as Row | undefined;
    return row ? (JSON.parse(String(row.data)) as T) : undefined;
  }

  async list<T>(collection: string, session: string, limit = 500): Promise<T[]> {
    const rows = this.conn
      .prepare(
        'SELECT data FROM docs WHERE collection = ? AND session = ? ORDER BY created_at DESC, rowid DESC LIMIT ?',
      )
      .all(collection, session, limit) as Row[];
    return rows.map((r) => JSON.parse(String(r.data)) as T);
  }

  async listAll<T>(collection: string, limit = 5000): Promise<Array<{ session: string; doc: T }>> {
    const rows = this.conn
      .prepare(
        'SELECT session, data FROM docs WHERE collection = ? ORDER BY created_at DESC, rowid DESC LIMIT ?',
      )
      .all(collection, limit) as Row[];
    return rows.map((r) => ({ session: String(r.session), doc: JSON.parse(String(r.data)) as T }));
  }

  async delete(collection: string, id: string): Promise<void> {
    this.conn.prepare('DELETE FROM docs WHERE collection = ? AND id = ?').run(collection, id);
  }

  async append<T>(session: string, kind: string, data: T, at = Date.now()): Promise<number> {
    const r = this.conn
      .prepare('INSERT INTO events (session, at, kind, data) VALUES (?, ?, ?, ?)')
      .run(session, at, kind, JSON.stringify(data));
    return Number(r.lastInsertRowid);
  }

  async events<T>(
    session: string,
    opts: { afterSeq?: number; kinds?: string[]; limit?: number; sinceAt?: number } = {},
  ): Promise<Array<StoredEvent<T>>> {
    const where = ['session = ?', 'seq > ?', 'at >= ?'];
    const args: Array<string | number> = [session, opts.afterSeq ?? 0, opts.sinceAt ?? 0];
    if (opts.kinds?.length) {
      where.push(`kind IN (${opts.kinds.map(() => '?').join(',')})`);
      args.push(...opts.kinds);
    }
    args.push(opts.limit ?? 5000);
    const rows = this.conn
      .prepare(
        `SELECT seq, session, at, kind, data FROM events WHERE ${where.join(' AND ')} ORDER BY seq ASC LIMIT ?`,
      )
      .all(...args) as Row[];
    return rows.map((r) => ({
      seq: Number(r.seq),
      session: String(r.session),
      at: Number(r.at),
      kind: String(r.kind),
      data: JSON.parse(String(r.data)) as T,
    }));
  }

  async purgeSessions(cutoff: number, keep: string[] = []): Promise<string[]> {
    const rows = this.conn
      .prepare(`SELECT id FROM docs WHERE collection = 'sessions' AND updated_at < ?`)
      .all(cutoff) as Row[];
    const ids = rows.map((r) => String(r.id)).filter((id) => !keep.includes(id));
    for (const id of ids) {
      this.conn.prepare('DELETE FROM docs WHERE session = ?').run(id);
      this.conn.prepare(`DELETE FROM docs WHERE collection = 'sessions' AND id = ?`).run(id);
      this.conn.prepare('DELETE FROM events WHERE session = ?').run(id);
    }
    return ids;
  }
}
