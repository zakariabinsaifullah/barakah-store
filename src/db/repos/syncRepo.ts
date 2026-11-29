/**
 * Database side of cloud sync: the outbox, applying rows that arrive from other devices,
 * sync bookkeeping and the sync log.
 *
 * `applyRemoteRows` is the ONE place that writes synced tables without the base helper:
 * a row from another device must keep that device's stamp and must not be queued again.
 */
import type { Db, SqlValue, Stmt } from '@/db/client';
import type { SyncOutboxRow } from '@/db/schema';
import { toDhakaIso } from '@/domain/dates';
import { isSyncedTable, type SyncedTable } from '@/sync/tables';

/** The oldest waiting entries; with `only`, just those of the given tables. */
export async function listOutbox(
  db: Db,
  limit: number,
  only?: readonly string[],
): Promise<SyncOutboxRow[]> {
  if (!only) {
    return db.query<SyncOutboxRow>('SELECT * FROM sync_outbox ORDER BY seq LIMIT ?', [limit]);
  }
  return db.query<SyncOutboxRow>(
    `SELECT * FROM sync_outbox WHERE tbl IN (${only.map(() => '?').join(', ')})
     ORDER BY seq LIMIT ?`,
    [...only, limit],
  );
}

/** How many waiting entries belong to tables other than the given ones. */
export async function countOutboxOutside(db: Db, tables: readonly string[]): Promise<number> {
  const rows = await db.query<{ n: number }>(
    `SELECT COUNT(*) AS n FROM sync_outbox WHERE tbl NOT IN (${tables.map(() => '?').join(', ')})`,
    [...tables],
  );
  return rows[0]?.n ?? 0;
}

/** The newest migration this database has run. */
export async function schemaVersion(db: Db): Promise<number> {
  try {
    const rows = await db.query<{ v: number | null }>(
      'SELECT MAX(version) AS v FROM schema_migrations',
    );
    return rows[0]?.v ?? 0;
  } catch {
    return 0;
  }
}

export async function loadRow(
  db: Db,
  table: SyncedTable,
  id: string,
): Promise<Record<string, SqlValue> | null> {
  const rows = await db.query<Record<string, SqlValue>>(`SELECT * FROM ${table} WHERE id = ?`, [
    id,
  ]);
  return rows[0] ?? null;
}

/** Removes sent entries, but only if the row was not changed again while it was being sent. */
export async function clearOutbox(
  db: Db,
  entries: Pick<SyncOutboxRow, 'seq' | 'queued_at'>[],
): Promise<void> {
  if (entries.length === 0) return;
  await db.batch(
    entries.map((e) => ({
      sql: 'DELETE FROM sync_outbox WHERE seq = ? AND queued_at = ?',
      params: [e.seq, e.queued_at],
    })),
  );
}

export async function markOutboxFailed(db: Db, seqs: number[], error: string): Promise<void> {
  if (seqs.length === 0) return;
  await db.batch(
    seqs.map((seq) => ({
      sql: 'UPDATE sync_outbox SET attempts = attempts + 1, last_error = ? WHERE seq = ?',
      params: [error.slice(0, 300), seq],
    })),
  );
}

const columnCache = new Map<string, string[]>();
async function columnsOf(db: Db, table: SyncedTable): Promise<string[]> {
  let cols = columnCache.get(table);
  if (!cols) {
    const rows = await db.query<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`);
    cols = rows.map((r) => r.name);
    columnCache.set(table, cols);
  }
  return cols;
}

export interface ApplyResult {
  /** Rows that were new here or newer than the local copy. */
  changed: number;
  /**
   * Rows this version of the app could not store in full (a table or a column it does not
   * know yet, written by a newer version on another computer). They must be fetched again
   * after this computer is updated.
   */
  unreadable: number;
}

/**
 * Stores rows that came from the cloud. A row replaces the local one only when its stamp is
 * newer (last writer wins), so applying the same row twice changes nothing.
 */
export async function applyRemoteRows(
  db: Db,
  rows: { table: string; row: Record<string, unknown> }[],
): Promise<ApplyResult> {
  // What is already here, so rows that change nothing are neither written nor counted.
  const local = new Map<string, string>();
  const idsByTable = new Map<SyncedTable, string[]>();
  for (const { table, row } of rows) {
    if (!isSyncedTable(table) || typeof row.id !== 'string') continue;
    idsByTable.set(table, [...(idsByTable.get(table) ?? []), row.id]);
  }
  for (const [table, ids] of idsByTable) {
    for (let i = 0; i < ids.length; i += 400) {
      const chunk = ids.slice(i, i + 400);
      const found = await db.query<{ id: string; hlc: string }>(
        `SELECT id, hlc FROM ${table} WHERE id IN (${chunk.map(() => '?').join(', ')})`,
        chunk,
      );
      for (const f of found) local.set(`${table}|${f.id}`, f.hlc);
    }
  }

  const stmts: Stmt[] = [];
  let unreadable = 0;
  for (const { table, row } of rows) {
    if (!isSyncedTable(table)) {
      unreadable += 1;
      continue;
    }
    if (typeof row.id !== 'string' || typeof row.hlc !== 'string') continue;
    // Only columns this version of the app knows; anything newer is ignored.
    const known = await columnsOf(db, table);
    if (Object.keys(row).some((c) => !known.includes(c))) unreadable += 1;
    const cols = known.filter((c) => c in row);
    if (!cols.includes('id')) continue;
    const mine = local.get(`${table}|${row.id}`);
    if (mine !== undefined && !(row.hlc > mine)) continue;
    const sets = cols.filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`);
    stmts.push({
      sql:
        `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ` +
        `ON CONFLICT(id) DO UPDATE SET ${sets.join(', ')} WHERE excluded.hlc > ${table}.hlc`,
      params: cols.map((c) => {
        const v = row[c];
        return typeof v === 'string' || typeof v === 'number' ? v : v == null ? null : String(v);
      }),
    });
  }
  if (stmts.length > 0) await db.batch(stmts);
  return { changed: stmts.length, unreadable };
}

// ───────── bookkeeping ─────────

export async function getSyncState(db: Db): Promise<Record<string, string>> {
  const rows = await db.query<{ key: string; value: string | null }>(
    'SELECT key, value FROM sync_state',
  );
  return Object.fromEntries(rows.map((r) => [r.key, r.value ?? '']));
}

export async function setSyncState(db: Db, values: Record<string, string>): Promise<void> {
  await db.batch(
    Object.entries(values).map(([key, value]) => ({
      sql:
        'INSERT INTO sync_state(key, value) VALUES (?, ?) ' +
        'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      params: [key, value],
    })),
  );
}

/** Keeps the clock's latest stamp, never moving it backwards. */
export async function saveClockMark(db: Db, hlc: string): Promise<void> {
  await db.batch([
    {
      sql:
        "INSERT INTO sync_state(key, value) VALUES ('hlc_last', ?) " +
        'ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE excluded.value > sync_state.value',
      params: [hlc],
    },
  ]);
}

// ───────── sync log ─────────

export type SyncLogKind = 'push' | 'pull' | 'error' | 'info';

export interface SyncLogRow {
  id: number;
  at: string;
  kind: SyncLogKind;
  message: string;
}

/** Adds an event and keeps only the newest 100. */
export async function addSyncLog(
  db: Db,
  kind: SyncLogKind,
  message: string,
  now = new Date(),
): Promise<void> {
  await db.batch([
    {
      sql: 'INSERT INTO sync_log(at, kind, message) VALUES (?, ?, ?)',
      params: [toDhakaIso(now), kind, message.slice(0, 500)],
    },
    {
      sql: 'DELETE FROM sync_log WHERE id NOT IN (SELECT id FROM sync_log ORDER BY id DESC LIMIT 100)',
    },
  ]);
}

export async function listSyncLog(db: Db): Promise<SyncLogRow[]> {
  return db.query<SyncLogRow>('SELECT * FROM sync_log ORDER BY id DESC LIMIT 100');
}
