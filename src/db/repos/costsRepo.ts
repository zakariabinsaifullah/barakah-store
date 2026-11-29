/**
 * "দোকানের খরচ": the shop's monthly bills and its one-time set-up costs.
 *
 * A monthly cost is an expense. If it was paid from the shop's cash drawer, the same batch
 * also writes a cash-book expense, so the cash book and the profit report count it once and
 * the drawer stays right. If it was paid some other way (from home, from the bank), only this
 * record exists and the profit report adds it in.
 * A fixed cost is a record of money put into the shop; it touches neither cash nor profit.
 */
import type { Db } from '@/db/client';
import { isValidYmd, toDhakaIso, type Ymd } from '@/domain/dates';
import { derivedId } from '@/domain/ids';
import { type RepoCtx, SyncBatch } from './base';
import { RepoError } from './errors';

export type CostType = 'monthly' | 'fixed';
/** "YYYY-MM". */
export type YearMonth = string;

export interface CostRow {
  id: string;
  cost_type: CostType;
  name: string;
  amount: number;
  month: YearMonth | null;
  paid_on: Ymd;
  cash_entry_id: string | null;
  note: string | null;
}

const COLS = 'id, cost_type, name, amount, month, paid_on, cash_entry_id, note';
const isYearMonth = (m: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m);

export function shiftMonth(month: YearMonth, by: number): YearMonth {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const n = y * 12 + (m - 1) + by;
  return `${String(Math.floor(n / 12)).padStart(4, '0')}-${String((n % 12) + 1).padStart(2, '0')}`;
}

export interface MonthlyCostInput {
  name: string;
  amount: number;
  /** The month the bill is for. */
  month: YearMonth;
  paidOn: Ymd;
  /** Paid out of the shop's cash drawer: it then also goes into the cash book. */
  fromCash: boolean;
  note?: string | null;
}

export async function addMonthlyCost(ctx: RepoCtx, input: MonthlyCostInput): Promise<string> {
  const name = input.name.trim();
  if (!name) throw new RepoError('required');
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new RepoError('badAmount');
  if (!isYearMonth(input.month) || !isValidYmd(input.paidOn)) throw new RepoError('badDate');
  const note = input.note?.trim() || null;
  const now = toDhakaIso(ctx.now());

  const batch = new SyncBatch(ctx);
  const id = batch.insert('shop_costs', {
    cost_type: 'monthly',
    name,
    amount: input.amount,
    month: input.month,
    paid_on: input.paidOn,
    note,
  });
  if (input.fromCash) {
    // The cash leaves the drawer on the day it was paid.
    const cashId = derivedId(id, 'cash');
    batch.insert('cash_entries', {
      id: cashId,
      entry_type: 'expense',
      category: name,
      amount: input.amount,
      entry_at: input.paidOn === now.slice(0, 10) ? now : `${input.paidOn}T12:00:00.000+06:00`,
      note: note ? `${input.month} · ${note}` : input.month,
    });
    batch.update('shop_costs', id, { cash_entry_id: cashId });
  }
  await batch.commit();
  return id;
}

export async function addFixedCost(
  ctx: RepoCtx,
  input: { name: string; amount: number; paidOn: Ymd; note?: string | null },
): Promise<string> {
  const name = input.name.trim();
  if (!name) throw new RepoError('required');
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new RepoError('badAmount');
  if (!isValidYmd(input.paidOn)) throw new RepoError('badDate');
  const batch = new SyncBatch(ctx);
  const id = batch.insert('shop_costs', {
    cost_type: 'fixed',
    name,
    amount: input.amount,
    month: null,
    paid_on: input.paidOn,
    note: input.note?.trim() || null,
  });
  await batch.commit();
  return id;
}

/** Removes a cost typed by mistake, together with its cash-book row if it has one. */
export async function removeCost(ctx: RepoCtx, id: string): Promise<void> {
  const rows = await ctx.db.query<{ cash_entry_id: string | null }>(
    'SELECT cash_entry_id FROM shop_costs WHERE id = ? AND deleted = 0',
    [id],
  );
  if (!rows[0]) throw new RepoError('notFound');
  const batch = new SyncBatch(ctx);
  batch.softDelete('shop_costs', id);
  if (rows[0].cash_entry_id) batch.softDelete('cash_entries', rows[0].cash_entry_id);
  await batch.commit();
}

/** Is this cash-book row the payment of a monthly cost? (Then it is removed from that screen.) */
export async function isCostCashEntry(db: Db, cashEntryId: string): Promise<boolean> {
  const rows = await db.query<{ id: string }>(
    'SELECT id FROM shop_costs WHERE cash_entry_id = ? AND deleted = 0 LIMIT 1',
    [cashEntryId],
  );
  return rows.length > 0;
}

export async function listMonthlyCosts(db: Db, month: YearMonth): Promise<CostRow[]> {
  return db.query<CostRow>(
    `SELECT ${COLS} FROM shop_costs
     WHERE deleted = 0 AND cost_type = 'monthly' AND month = ?
     ORDER BY paid_on, created_at`,
    [month],
  );
}

export async function listFixedCosts(db: Db): Promise<CostRow[]> {
  return db.query<CostRow>(
    `SELECT ${COLS} FROM shop_costs
     WHERE deleted = 0 AND cost_type = 'fixed' ORDER BY paid_on DESC, created_at DESC`,
  );
}

/** Names typed before, most used first, for the suggestions of the form. */
export async function listCostNames(db: Db, type: CostType): Promise<string[]> {
  const rows = await db.query<{ name: string }>(
    `SELECT name FROM shop_costs WHERE deleted = 0 AND cost_type = ?
     GROUP BY name ORDER BY COUNT(*) DESC, name`,
    [type],
  );
  return rows.map((r) => r.name);
}

export interface UsualCost {
  name: string;
  /** What it cost the last time. */
  amount: number;
}

/**
 * Bills paid in one of the three months before `month` that have no row for `month` yet:
 * the "not paid yet this month" reminder.
 */
export async function unpaidUsualCosts(db: Db, month: YearMonth): Promise<UsualCost[]> {
  return db.query<UsualCost>(
    `SELECT c.name, c.amount FROM shop_costs c
     WHERE c.deleted = 0 AND c.cost_type = 'monthly' AND c.month >= ? AND c.month < ?
       AND c.month = (SELECT MAX(x.month) FROM shop_costs x
                      WHERE x.deleted = 0 AND x.cost_type = 'monthly' AND x.name = c.name
                        AND x.month < ?)
       AND NOT EXISTS (SELECT 1 FROM shop_costs y
                       WHERE y.deleted = 0 AND y.cost_type = 'monthly' AND y.name = c.name
                         AND y.month = ?)
     GROUP BY c.name ORDER BY c.name`,
    [shiftMonth(month, -3), month, month, month],
  );
}

/** Total of each of the twelve months ending with `month`, oldest first. */
export async function monthlyCostTotals(
  db: Db,
  month: YearMonth,
): Promise<{ month: YearMonth; total: number }[]> {
  const rows = await db.query<{ month: YearMonth; total: number }>(
    `SELECT month, SUM(amount) AS total FROM shop_costs
     WHERE deleted = 0 AND cost_type = 'monthly' AND month > ? AND month <= ?
     GROUP BY month ORDER BY month`,
    [shiftMonth(month, -12), month],
  );
  return rows;
}

/**
 * Monthly costs NOT paid from the shop's cash, by name, for the profit report. (Those paid
 * from cash are already among the cash-book expenses.)
 */
export async function nonCashCosts(
  db: Db,
  from: Ymd,
  to: Ymd,
): Promise<{ category: string; amount: number }[]> {
  return db.query<{ category: string; amount: number }>(
    `SELECT name AS category, SUM(amount) AS amount FROM shop_costs
     WHERE deleted = 0 AND cost_type = 'monthly' AND cash_entry_id IS NULL
       AND paid_on BETWEEN ? AND ?
     GROUP BY name`,
    [from, to],
  );
}
