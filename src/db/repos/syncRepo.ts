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

export async function listOutbox(db: Db, limit: number): Promise<SyncOutboxRow[]> {
  return db.query<SyncOutboxRow>('SELECT * FROM sync_outbox ORDER BY seq LIMIT ?', [limit]);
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

/**
 * Stores rows that came from the cloud. A row replaces the local one only when its stamp is
 * newer (last writer wins), so applying the same row twice changes nothing.
 * Returns how many rows were offered.
 */
export async function applyRemoteRows(
  db: Db,
  rows: { table: string; row: Record<string, unknown> }[],
): Promise<number> {
  const stmts: Stmt[] = [];
  for (const { table, row } of rows) {
    if (!isSyncedTable(table) || typeof row.id !== 'string' || typeof row.hlc !== 'string')
      continue;
    // Only columns this version of the app knows; anything newer is ignored.
    const cols = (await columnsOf(db, table)).filter((c) => c in row);
    if (!cols.includes('id')) continue;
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
  await db.batch(stmts);
  return stmts.length;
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
