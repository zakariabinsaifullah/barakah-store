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
  countOutboxOutside,
  getSyncState,
  listOutbox,
  loadRow,
  markOutboxFailed,
  saveClockMark,
  schemaVersion,
  setSyncState,
} from '@/db/repos/syncRepo';
import { type Hlc, parseHlc } from '@/domain/hlc';
import { parseQuota, quotaToState, readsLeft, writesLeft } from './quota';
import { docKey, type OutgoingDoc, type Remote } from './remote';
import { isSyncedTable, type SyncedTable } from './tables';

export const PUSH_BATCH = 400;
export const PULL_PAGE = 500;
/** Pulls start a little before the last cursor: late-committed writes are never missed. */
export const PULL_OVERLAP_MS = 2 * 60_000;
/** A PC clock more than this far from the server's is treated as wrong. */
export const MAX_SKEW_MS = 5 * 60_000;
/** While the clock looks wrong, the server is asked for the time at most this often. */
export const CLOCK_PROBE_EVERY_MS = 5 * 60_000;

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
  'mfs_transactions',
  'recharge_transactions',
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

const isSkewed = (ms: number) => Math.abs(ms) > MAX_SKEW_MS;

/**
 * Asks the server for the time when this computer's clock has never been checked, or looked
 * wrong last time. Without this, a clock that was fixed would stay "wrong" until some other
 * row happened to be sent, and the held rows would wait forever.
 */
async function checkClock(deps: SyncDeps, state: Record<string, string>): Promise<number> {
  const known = state.clock_skew_ms !== undefined && state.clock_skew_ms !== '';
  const skew = Number(state.clock_skew_ms) || 0;
  if (!deps.remote.serverTime || (known && !isSkewed(skew))) return skew;
  const last = Number(state.clock_probe_at) || 0;
  if (known && Math.abs(deps.now() - last) < CLOCK_PROBE_EVERY_MS) return skew;
  const serverTime = await deps.remote.serverTime();
  const quota = parseQuota(state, deps.now());
  quota.writes += 1;
  quota.reads += 1;
  const next: Record<string, string> = {
    ...quotaToState(quota),
    clock_probe_at: String(deps.now()),
  };
  if (serverTime !== null) next.clock_skew_ms = String(deps.now() - serverTime);
  await setSyncState(deps.db, next);
  return serverTime === null ? skew : deps.now() - serverTime;
}

export async function push(deps: SyncDeps): Promise<PushOutcome> {
  const { db, remote } = deps;
  const skewed = isSkewed(await checkClock(deps, await getSyncState(db)));
  const state = await getSyncState(db);
  const quota = parseQuota(state, deps.now());
  const room = Math.min(PUSH_BATCH, writesLeft(quota));
  if (room === 0) throw new QuotaReached();

  // With a wrong clock only the add-only tables are read, so held rows can never fill the
  // page and block the rows behind them.
  const only = skewed ? SAFE_WITH_BAD_CLOCK : undefined;
  const entries = await listOutbox(db, room, only);
  const held = skewed ? await countOutboxOutside(db, SAFE_WITH_BAD_CLOCK) : 0;
  const docs: OutgoingDoc[] = [];
  const sending: typeof entries = [];
  const gone: typeof entries = [];
  for (const entry of entries) {
    if (!isSyncedTable(entry.tbl)) {
      gone.push(entry);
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
  const left = await listOutbox(db, 1, only);
  return {
    pushed: docs.length - result.rejected.length,
    rejected: result.rejected.length,
    held,
    remaining: left.length > 0 ? Math.max(1, held) : held,
  };
}

export interface PullOutcome {
  fetched: number;
  applied: number;
}

/**
 * Fetches what the other computers wrote. Progress (the cursor and the read count) is saved
 * after every page, so a pull that stops half-way — no internet, or the day's free reads used
 * up — carries on from there next time instead of starting again.
 */
export async function pull(deps: SyncDeps): Promise<PullOutcome> {
  const { db, remote, clock } = deps;
  const state = await getSyncState(db);
  const quota = parseQuota(state, deps.now());
  if (readsLeft(quota) === 0) throw new QuotaReached();
  let cursor = Number(state.pull_cursor) || 0;

  // Rows that an older version of this app could not store are fetched again once the app
  // has been updated (its database has run a newer migration since).
  const schema = await schemaVersion(db);
  let unreadSince = Number(state.unread_since) || 0;
  let unreadSchema = Number(state.unread_schema) || 0;
  if (unreadSince > 0 && schema > unreadSchema) {
    cursor = Math.min(cursor, unreadSince - 1);
    unreadSince = 0;
    unreadSchema = 0;
    await setSyncState(db, { pull_cursor: String(cursor), unread_since: '', unread_schema: '' });
  }

  let newest = cursor;
  let applied = 0;
  let counted = 0;
  let quotaHit = false;
  // A stamp far ahead of the server's time comes from a PC with a wrong clock: its rows are
  // stored, but this clock does not follow it into the future.
  const latestSane = deps.now() - (Number(state.clock_skew_ms) || 0) + MAX_SKEW_MS;

  const fetched = await remote.pull(
    Math.max(0, cursor - PULL_OVERLAP_MS),
    PULL_PAGE,
    async (docs) => {
      const rows = [];
      let pageUnreadFrom = 0;
      for (const doc of docs) {
        newest = Math.max(newest, doc.sts);
        try {
          const row = JSON.parse(doc.d) as Record<string, unknown>;
          if (parseHlc(doc.hlc).pt <= latestSane) clock.receive(doc.hlc);
          rows.push({ table: doc.t, row, sts: doc.sts });
        } catch {
          // A doc this app cannot read is skipped; it must not stop the others.
          pageUnreadFrom = pageUnreadFrom ? Math.min(pageUnreadFrom, doc.sts) : doc.sts;
        }
      }
      const result = await applyRemoteRows(db, rows);
      applied += result.changed;
      if (result.unreadable > 0) {
        // The page is in time order: its first row is early enough to cover them all.
        const first = rows[0]?.sts ?? 0;
        pageUnreadFrom = pageUnreadFrom ? Math.min(pageUnreadFrom, first) : first;
      }
      if (pageUnreadFrom > 0) {
        unreadSince = unreadSince ? Math.min(unreadSince, pageUnreadFrom) : pageUnreadFrom;
        unreadSchema = schema;
      }
      quota.reads += docs.length;
      counted += docs.length;
      await setSyncState(db, {
        ...quotaToState(quota),
        pull_cursor: String(newest),
        ...(unreadSince > 0
          ? { unread_since: String(unreadSince), unread_schema: String(unreadSchema) }
          : {}),
      });
      await saveClockMark(db, clock.peek());
      if (readsLeft(quota) === 0) {
        quotaHit = true;
        return false;
      }
      return true;
    },
  );

  // Every query costs at least one read, even when nothing comes back.
  if (counted === 0) {
    quota.reads += 1;
    await setSyncState(db, quotaToState(quota));
  }
  if (quotaHit) throw new QuotaReached();
  return { fetched, applied };
}

export { docKey };
