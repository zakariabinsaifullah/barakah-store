/**
 * Sync engine. Local SQLite is the source of truth on each device; the cloud is a relay.
 *  - push: send the rows waiting in the outbox;
 *  - pull: fetch what other devices wrote and apply it (newest stamp wins per row).
 * Nothing here knows about Firebase: it talks to a `Remote`.
 */
import type { Db } from '@/db/client';
import {
  applyRemoteRows,
  clearOutbox,
  getSyncState,
  listOutbox,
  loadRow,
  markOutboxFailed,
  saveClockMark,
  setSyncState,
} from '@/db/repos/syncRepo';
import type { Hlc } from '@/domain/hlc';
import { parseQuota, quotaToState, readsLeft, writesLeft } from './quota';
import { docKey, type OutgoingDoc, type Remote } from './remote';
import { isSyncedTable, type SyncedTable } from './tables';

export const PUSH_BATCH = 400;
export const PULL_PAGE = 500;
/** Pulls start a little before the last cursor: late-committed writes are never missed. */
export const PULL_OVERLAP_MS = 2 * 60_000;
/** A PC clock more than this far from the server's is treated as wrong. */
export const MAX_SKEW_MS = 5 * 60_000;

/**
 * Rows in these tables are only ever added, so they can never conflict. They keep syncing
 * even when the PC clock is wrong; everything else waits until the clock is fixed.
 */
const SAFE_WITH_BAD_CLOCK: readonly SyncedTable[] = [
  'stock_movements',
  'customer_ledger',
  'supplier_ledger',
  'sale_items',
  'purchase_items',
];

export interface SyncDeps {
  db: Db;
  clock: Hlc;
  remote: Remote;
  /** Milliseconds since 1970; injectable for tests. */
  now: () => number;
}

export class QuotaReached extends Error {
  constructor() {
    super('quota');
    this.name = 'QuotaReached';
  }
}

export interface PushOutcome {
  pushed: number;
  /** Refused by the cloud because it already had a newer version. */
  rejected: number;
  /** Kept back because the PC clock is wrong. */
  held: number;
  /** Still waiting (more than one batch, or held). */
  remaining: number;
}

export async function push(deps: SyncDeps): Promise<PushOutcome> {
  const { db, remote } = deps;
  const state = await getSyncState(db);
  const quota = parseQuota(state, deps.now());
  const room = Math.min(PUSH_BATCH, writesLeft(quota));
  if (room === 0) throw new QuotaReached();
  const skewed = Math.abs(Number(state.clock_skew_ms) || 0) > MAX_SKEW_MS;

  const entries = await listOutbox(db, room);
  const docs: OutgoingDoc[] = [];
  const sending: typeof entries = [];
  const gone: typeof entries = [];
  let held = 0;
  for (const entry of entries) {
    if (!isSyncedTable(entry.tbl)) {
      gone.push(entry);
      continue;
    }
    if (skewed && !SAFE_WITH_BAD_CLOCK.includes(entry.tbl)) {
      held += 1;
      continue;
    }
    const row = await loadRow(db, entry.tbl, entry.row_id);
    if (!row) {
      gone.push(entry);
      continue;
    }
    docs.push({
      t: entry.tbl,
      id: entry.row_id,
      d: JSON.stringify(row),
      hlc: String(row.hlc),
      dev: String(row.device_id),
      del: row.deleted ? 1 : 0,
    });
    sending.push(entry);
  }
  await clearOutbox(db, gone);
  if (docs.length === 0) return { pushed: 0, rejected: 0, held, remaining: held };

  let result;
  try {
    result = await remote.push(docs);
  } catch (e) {
    await markOutboxFailed(
      db,
      sending.map((s) => s.seq),
      e instanceof Error ? e.message : String(e),
    );
    throw e;
  }
  // Refused docs leave the outbox too: the cloud has a newer version, which the pull brings.
  await clearOutbox(db, sending);
  quota.writes += docs.length;
  const next: Record<string, string> = quotaToState(quota);
  if (result.serverTime !== null) next.clock_skew_ms = String(deps.now() - result.serverTime);
  await setSyncState(db, next);
  const left = await listOutbox(db, 1);
  return {
    pushed: docs.length - result.rejected.length,
    rejected: result.rejected.length,
    held,
    remaining: left.length > 0 ? Math.max(1, held) : 0,
  };
}

export interface PullOutcome {
  fetched: number;
  applied: number;
}

export async function pull(deps: SyncDeps): Promise<PullOutcome> {
  const { db, remote, clock } = deps;
  const state = await getSyncState(db);
  const quota = parseQuota(state, deps.now());
  if (readsLeft(quota) === 0) throw new QuotaReached();
  const cursor = Number(state.pull_cursor) || 0;
  let newest = cursor;
  let applied = 0;

  const fetched = await remote.pull(
    Math.max(0, cursor - PULL_OVERLAP_MS),
    PULL_PAGE,
    async (docs) => {
      const rows = [];
      for (const doc of docs) {
        newest = Math.max(newest, doc.sts);
        try {
          clock.receive(doc.hlc);
          rows.push({ table: doc.t, row: JSON.parse(doc.d) as Record<string, unknown> });
        } catch {
          // A doc this app cannot read is skipped; it must not stop the others.
        }
      }
      applied += await applyRemoteRows(db, rows);
    },
  );

  // Every query costs at least one read, even when nothing comes back.
  quota.reads += Math.max(1, fetched);
  await setSyncState(db, { ...quotaToState(quota), pull_cursor: String(newest) });
  await saveClockMark(db, clock.peek());
  return { fetched, applied };
}

export { docKey };
