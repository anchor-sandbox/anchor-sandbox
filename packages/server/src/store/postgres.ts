import pg from 'pg';
import type { Store, StoredEvent } from './types.ts';

export class PostgresStore implements Store {
  readonly kind = 'postgres' as const;
  private readonly pool: pg.Pool;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 10 });
  }

  async init(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS docs (
        collection TEXT NOT NULL,
        id TEXT NOT NULL,
        session TEXT NOT NULL,
        data JSONB NOT NULL,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        seq BIGSERIAL,
        PRIMARY KEY (collection, id)
      );
      CREATE INDEX IF NOT EXISTS docs_session ON docs (collection, session, created_at);
      CREATE TABLE IF NOT EXISTS events (
        seq BIGSERIAL PRIMARY KEY,
        session TEXT NOT NULL,
        at BIGINT NOT NULL,
        kind TEXT NOT NULL,
        data JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS events_session ON events (session, seq);
    `);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async put<T>(collection: string, id: string, session: string, doc: T): Promise<void> {
    const now = Date.now();
    await this.pool.query(
      `INSERT INTO docs (collection, id, session, data, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $5)
       ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, session = EXCLUDED.session, updated_at = EXCLUDED.updated_at`,
      [collection, id, session, JSON.stringify(doc), now],
    );
  }

  async insertOnce<T>(collection: string, id: string, session: string, doc: T): Promise<boolean> {
    const now = Date.now();
    const r = await this.pool.query(
      `INSERT INTO docs (collection, id, session, data, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $5)
       ON CONFLICT (collection, id) DO NOTHING`,
      [collection, id, session, JSON.stringify(doc), now],
    );
    return r.rowCount === 1;
  }

  async get<T>(collection: string, id: string): Promise<T | undefined> {
    const r = await this.pool.query('SELECT data FROM docs WHERE collection = $1 AND id = $2', [
      collection,
      id,
    ]);
    return r.rows[0]?.data as T | undefined;
  }

  async list<T>(collection: string, session: string, limit = 500): Promise<T[]> {
    const r = await this.pool.query(
      'SELECT data FROM docs WHERE collection = $1 AND session = $2 ORDER BY created_at DESC, seq DESC LIMIT $3',
      [collection, session, limit],
    );
    return r.rows.map((row) => row.data as T);
  }

  async listAll<T>(collection: string, limit = 5000): Promise<Array<{ session: string; doc: T }>> {
    const r = await this.pool.query(
      'SELECT session, data FROM docs WHERE collection = $1 ORDER BY created_at DESC, seq DESC LIMIT $2',
      [collection, limit],
    );
    return r.rows.map((row) => ({ session: row.session as string, doc: row.data as T }));
  }

  async delete(collection: string, id: string): Promise<void> {
    await this.pool.query('DELETE FROM docs WHERE collection = $1 AND id = $2', [collection, id]);
  }

  async append<T>(session: string, kind: string, data: T, at = Date.now()): Promise<number> {
    const r = await this.pool.query(
      'INSERT INTO events (session, at, kind, data) VALUES ($1, $2, $3, $4) RETURNING seq',
      [session, at, kind, JSON.stringify(data)],
    );
    return Number(r.rows[0].seq);
  }

  async events<T>(
    session: string,
    opts: { afterSeq?: number; kinds?: string[]; limit?: number; sinceAt?: number } = {},
  ): Promise<Array<StoredEvent<T>>> {
    const args: unknown[] = [session, opts.afterSeq ?? 0, opts.sinceAt ?? 0];
    let kindClause = '';
    if (opts.kinds?.length) {
      args.push(opts.kinds);
      kindClause = ` AND kind = ANY($${args.length})`;
    }
    args.push(opts.limit ?? 5000);
    const r = await this.pool.query(
      `SELECT seq, session, at, kind, data FROM events WHERE session = $1 AND seq > $2 AND at >= $3${kindClause} ORDER BY seq ASC LIMIT $${args.length}`,
      args,
    );
    return r.rows.map((row) => ({
      seq: Number(row.seq),
      session: row.session as string,
      at: Number(row.at),
      kind: row.kind as string,
      data: row.data as T,
    }));
  }

  async purgeSessions(cutoff: number, keep: string[] = []): Promise<string[]> {
    const r = await this.pool.query(
      `SELECT id FROM docs WHERE collection = 'sessions' AND updated_at < $1`,
      [cutoff],
    );
    const ids = r.rows.map((row) => row.id as string).filter((id) => !keep.includes(id));
    for (const id of ids) {
      await this.pool.query('DELETE FROM docs WHERE session = $1', [id]);
      await this.pool.query(`DELETE FROM docs WHERE collection = 'sessions' AND id = $1`, [id]);
      await this.pool.query('DELETE FROM events WHERE session = $1', [id]);
    }
    return ids;
  }
}
