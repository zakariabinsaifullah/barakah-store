/** Test database: better-sqlite3 running the REAL migration files, behind the same Db interface. */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import type { Db, SqlValue, Stmt } from '@/db/client';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../src-tauri/migrations');

export interface NodeDb extends Db {
  raw: Database.Database;
  close(): void;
}

export function runMigrations(raw: Database.Database): void {
  raw.exec(
    'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)',
  );
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .sort();
  for (const file of files) {
    const version = Number(file.slice(0, 4));
    if (raw.prepare('SELECT 1 FROM schema_migrations WHERE version = ?').get(version)) continue;
    raw.transaction(() => {
      raw.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
      raw
        .prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)')
        .run(version, new Date().toISOString());
    })();
  }
}

/** In-memory database for tests. */
export function createTestDb(): NodeDb {
  return createNodeDb(':memory:');
}

/** A copy of a test database as it is right now (like restoring a backup of it). */
export function cloneTestDb(source: NodeDb): NodeDb {
  return wrap(new Database(source.raw.serialize()));
}

/** Opens (and migrates) a database file; also used by the demo-data script. */
export function createNodeDb(path: string): NodeDb {
  const raw = new Database(path);
  if (path !== ':memory:') raw.pragma('journal_mode = WAL');
  raw.pragma('busy_timeout = 5000');
  raw.pragma('foreign_keys = OFF');
  runMigrations(raw);
  return wrap(raw);
}

function wrap(raw: Database.Database): NodeDb {
  return {
    raw,
    close: () => raw.close(),
    async query<T>(sql: string, params: SqlValue[] = []): Promise<T[]> {
      const stmt = raw.prepare(sql);
      // Same rule as the Rust bridge: db_query never changes data.
      if (!stmt.readonly) throw new Error('db_query only accepts SELECT statements');
      return stmt.all(...params) as T[];
    },
    async batch(stmts: Stmt[]): Promise<void> {
      raw.transaction(() => {
        for (const s of stmts) raw.prepare(s.sql).run(...(s.params ?? []));
      })();
    },
  };
}
