/** First-expiry-first-out: which batches a sale line takes its stock from. Pure logic. */
import type { Ymd } from './dates';

export interface StockBatch {
  batch_id: string;
  expiry_date: Ymd | null;
  received_at: string;
  /** Base units in stock (can be zero or negative). */
  qty: number;
  units_per_pack: number;
  mrp_per_pack: number;
  purchase_price_per_pack: number;
}

export interface Split<B extends StockBatch = StockBatch> {
  batch: B;
  qty: number;
}

export type PlanError = 'noBatch' | 'expiredOnly';

export interface LinePlan<B extends StockBatch = StockBatch> {
  /** One entry per batch used; quantities add up to what was asked for. */
  splits: Split<B>[];
  /** How many units are being sold beyond what the records say is in stock. */
  shortfall: number;
  error: PlanError | null;
}

/** A batch is expired from the day after its expiry date. */
export function isExpired(batch: Pick<StockBatch, 'expiry_date'>, today: Ymd): boolean {
  return !!batch.expiry_date && batch.expiry_date < today;
}

/** Earliest expiry first; batches without an expiry last; then the oldest received. */
export function sortFefo<B extends StockBatch>(batches: readonly B[]): B[] {
  return [...batches].sort((a, b) => {
    if (a.expiry_date !== b.expiry_date) {
      if (a.expiry_date === null) return 1;
      if (b.expiry_date === null) return -1;
      return a.expiry_date < b.expiry_date ? -1 : 1;
    }
    return a.received_at < b.received_at ? -1 : a.received_at > b.received_at ? 1 : 0;
  });
}

/**
 * Plans one sale line. Expired batches are never picked automatically.
 * With `batchId` the owner chose the batch by hand and everything comes from it.
 * Anything beyond the recorded stock is reported as `shortfall` (overselling needs a confirm).
 */
export function planLine<B extends StockBatch>(
  batches: readonly B[],
  qty: number,
  today: Ymd,
  opts: { batchId?: string | null; allowExpired?: boolean } = {},
): LinePlan<B> {
  if (!Number.isInteger(qty) || qty <= 0)
    throw new Error(`qty must be a positive integer, got ${qty}`);

  if (opts.batchId) {
    const batch = batches.find((b) => b.batch_id === opts.batchId);
    if (!batch) return { splits: [], shortfall: 0, error: 'noBatch' };
    if (isExpired(batch, today) && !opts.allowExpired) {
      return { splits: [], shortfall: 0, error: 'expiredOnly' };
    }
    return {
      splits: [{ batch, qty }],
      shortfall: Math.max(0, qty - Math.max(batch.qty, 0)),
      error: null,
    };
  }

  const usable = sortFefo(batches.filter((b) => opts.allowExpired || !isExpired(b, today)));
  if (usable.length === 0) {
    return { splits: [], shortfall: 0, error: batches.length > 0 ? 'expiredOnly' : 'noBatch' };
  }
  const splits: Split<B>[] = [];
  let remaining = qty;
  for (const batch of usable) {
    if (remaining === 0) break;
    if (batch.qty <= 0) continue;
    const take = Math.min(batch.qty, remaining);
    splits.push({ batch, qty: take });
    remaining -= take;
  }
  if (remaining > 0) {
    // Oversold units go on the last batch used (or the first usable one when nothing is in stock).
    const last = splits[splits.length - 1];
    if (last) last.qty += remaining;
    else splits.push({ batch: usable[0] as B, qty: remaining });
  }
  return { splits, shortfall: remaining, error: null };
}
