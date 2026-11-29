/**
 * Base helper for every write to a synced table.
 * It stamps updated_at / hlc / device_id and queues the row in sync_outbox,
 * all inside the same atomic batch as the business change. Never write synced tables by hand.
 */
import type { Db, SqlValue, Stmt } from '@/db/client';
import { toDhakaIso } from '@/domain/dates';
import type { Hlc } from '@/domain/hlc';
import { newId } from '@/domain/ids';
import { APPEND_ONLY_TABLES, isSyncedTable, SYNCED_TABLES, type SyncedTable } from '@/sync/tables';

export interface RepoCtx {
  db: Db;
  clock: Hlc;
  deviceId: string;
  /** Injectable for tests. */
  now: () => Date;
}

export type RowData = Record<string, SqlValue>;

let queue: Promise<unknown> = Promise.resolve();
/**
 * Runs one business action at a time. Anything that reads the current state and then writes
 * (a sale, a void, a return, a payment) goes through here, so a double click or two quick
 * saves can never both act on the same "before" picture. Do not nest calls.
 */
export function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

const IDENT = /^[a-z_][a-z0-9_]*$/;
const SYNC_COLUMNS = ['id', 'created_at', 'updated_at', 'hlc', 'device_id', 'deleted'];
const SYNCED_WRITE = new RegExp(
  `\\b(?:INSERT\\s+(?:OR\\s+\\w+\\s+)?INTO|UPDATE|DELETE\\s+FROM|REPLACE\\s+INTO)\\s+["\`]?(?:${SYNCED_TABLES.join('|')})\\b`,
  'i',
);

function checkTable(table: string): asserts table is SyncedTable {
  if (!isSyncedTable(table)) throw new Error(`Not a synced table: ${table}`);
}

function checkColumns(data: RowData, allowId: boolean): string[] {
  const cols = Object.keys(data);
  for (const c of cols) {
    if (!IDENT.test(c)) throw new Error(`Bad column name: ${c}`);
    if (SYNC_COLUMNS.includes(c) && !(allowId && c === 'id')) {
      throw new Error(`Column "${c}" is managed by the base repository`);
    }
  }
  return cols;
}

/** Collects the statements of ONE business action and commits them as one transaction. */
export class SyncBatch {
  private readonly stmts: Stmt[] = [];
  private syncedWrites = 0;

  constructor(private readonly ctx: RepoCtx) {}

  private stamp() {
    return { at: toDhakaIso(this.ctx.now()), hlc: this.ctx.clock.now() };
  }

  private enqueue(table: SyncedTable, id: string, at: string): void {
    this.stmts.push({
      sql:
        'INSERT INTO sync_outbox(tbl, row_id, queued_at) VALUES (?, ?, ?) ' +
        'ON CONFLICT(tbl, row_id) DO UPDATE SET queued_at = excluded.queued_at, attempts = 0',
      params: [table, id, at],
    });
    this.syncedWrites += 1;
  }

  /** New row. Returns its id (a fresh UUID v7 unless `data.id` is given). */
  insert(table: SyncedTable, data: RowData): string {
    checkTable(table);
    const cols = checkColumns(data, true).filter((c) => c !== 'id');
    const id = typeof data.id === 'string' && data.id ? data.id : newId();
    const { at, hlc } = this.stamp();
    const all = ['id', 'created_at', 'updated_at', 'hlc', 'device_id', 'deleted', ...cols];
    this.stmts.push({
      sql: `INSERT INTO ${table} (${all.join(', ')}) VALUES (${all.map(() => '?').join(', ')})`,
      params: [id, at, at, hlc, this.ctx.deviceId, 0, ...cols.map((c) => data[c] ?? null)],
    });
    this.enqueue(table, id, at);
    return id;
  }

  /** Changes some columns of an existing row. Not allowed on ledgers. */
  update(table: SyncedTable, id: string, patch: RowData): void {
    checkTable(table);
    if (APPEND_ONLY_TABLES.includes(table)) {
      throw new Error(`${table} is append-only: add a correction row instead`);
    }
    const cols = checkColumns(patch, false);
    if (cols.length === 0) return;
    this.writeUpdate(table, id, cols, patch);
  }

  /** Soft delete (deleted = 1). Rows are never removed. Not allowed on ledgers. */
  softDelete(table: SyncedTable, id: string): void {
    checkTable(table);
    if (APPEND_ONLY_TABLES.includes(table)) {
      throw new Error(`${table} is append-only: add a reversal row instead`);
    }
    this.writeUpdate(table, id, ['deleted'], { deleted: 1 });
  }

  private writeUpdate(table: SyncedTable, id: string, cols: string[], values: RowData): void {
    const { at, hlc } = this.stamp();
    const sets = [...cols, 'updated_at', 'hlc', 'device_id'].map((c) => `${c} = ?`).join(', ');
    this.stmts.push({
      sql: `UPDATE ${table} SET ${sets} WHERE id = ?`,
      params: [...cols.map((c) => values[c] ?? null), at, hlc, this.ctx.deviceId, id],
    });
    this.enqueue(table, id, at);
  }

  /** A statement on a local-only table (app_settings, invoice_counters, …). */
  local(stmt: Stmt): void {
    if (SYNCED_WRITE.test(stmt.sql)) {
      throw new Error('Use insert/update/softDelete for synced tables');
    }
    this.stmts.push(stmt);
  }

  get size(): number {
    return this.stmts.length;
  }

  async commit(): Promise<void> {
    if (this.stmts.length === 0) return;
    const stmts = [...this.stmts];
    if (this.syncedWrites > 0) {
      // Remember the clock so stamps stay increasing after a restart, even if the PC clock goes back.
      stmts.push({
        sql:
          "INSERT INTO sync_state(key, value) VALUES ('hlc_last', ?) " +
          'ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE excluded.value > sync_state.value',
        params: [this.ctx.clock.peek()],
      });
    }
    this.stmts.length = 0;
    this.syncedWrites = 0;
    await this.ctx.db.batch(stmts);
  }
}
