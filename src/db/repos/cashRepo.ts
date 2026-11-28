/** Cash book ("ক্যাশ হিসাব"): income, expenses, owner money, and the cash of each day. */
import type { Db } from '@/db/client';
import { addDays, toDhakaIso, type Ymd } from '@/domain/dates';
import { type RepoCtx, SyncBatch } from './base';
import { RepoError } from './errors';
import { getAllSettings, setSettings } from './settingsRepo';

export type CashEntryType = 'income' | 'expense' | 'owner_withdraw' | 'owner_deposit';

export interface CashEntryRow {
  id: string;
  entry_type: CashEntryType | 'sale_refund';
  category: string;
  amount: number;
  entry_at: string;
  note: string | null;
}

export const dayStart = (day: Ymd) => `${day}T00:00:00.000+06:00`;
export const dayEnd = (day: Ymd) => `${day}T23:59:59.999+06:00`;

export async function addCashEntry(
  ctx: RepoCtx,
  input: { type: CashEntryType; category: string; amount: number; note?: string | null },
): Promise<string> {
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new RepoError('badAmount');
  const category = input.category.trim();
  if (!category) throw new RepoError('required');
  const batch = new SyncBatch(ctx);
  const id = batch.insert('cash_entries', {
    entry_type: input.type,
    category,
    amount: input.amount,
    entry_at: toDhakaIso(ctx.now()),
    note: input.note?.trim() || null,
  });
  await batch.commit();
  return id;
}

/** Removes an entry typed by mistake (soft delete). Sale refunds cannot be removed here. */
export async function removeCashEntry(ctx: RepoCtx, id: string): Promise<void> {
  const rows = await ctx.db.query<{ entry_type: string }>(
    'SELECT entry_type FROM cash_entries WHERE id = ? AND deleted = 0',
    [id],
  );
  if (!rows[0]) throw new RepoError('notFound');
  if (rows[0].entry_type === 'sale_refund') throw new RepoError('refundFixed');
  const batch = new SyncBatch(ctx);
  batch.softDelete('cash_entries', id);
  await batch.commit();
}

export async function listCashEntries(db: Db, day: Ymd): Promise<CashEntryRow[]> {
  return db.query<CashEntryRow>(
    `SELECT id, entry_type, category, amount, entry_at, note FROM cash_entries
     WHERE deleted = 0 AND entry_at BETWEEN ? AND ? ORDER BY entry_at DESC, id DESC`,
    [dayStart(day), dayEnd(day)],
  );
}

export async function listCashCategories(db: Db): Promise<string[]> {
  const rows = await db.query<{ category: string }>(
    `SELECT DISTINCT category FROM cash_entries
     WHERE deleted = 0 AND entry_type <> 'sale_refund' ORDER BY category`,
  );
  return rows.map((r) => r.category);
}

/** Cash in and out over some days. All paisa, all positive. */
export interface CashFlow {
  cashSales: number;
  dueCollected: number;
  income: number;
  ownerDeposit: number;
  paidToCompanies: number;
  expenses: number;
  ownerWithdraw: number;
  refunds: number;
  /** Cash brought back from the mobile-banking drawer. */
  fromMfs: number;
  /** Cash moved to the mobile-banking drawer. */
  toMfs: number;
  /** Cash customers paid for recharges (Flexiload). */
  rechargeIn: number;
  /** Cash paid on the spot for load bought from a distributor. */
  rechargeOut: number;
}

export function netCash(f: CashFlow): number {
  return (
    f.cashSales +
    f.dueCollected +
    f.income +
    f.ownerDeposit +
    f.fromMfs +
    f.rechargeIn -
    f.rechargeOut -
    f.toMfs -
    f.paidToCompanies -
    f.expenses -
    f.ownerWithdraw -
    f.refunds
  );
}

/** Cash movements from `from` to `to` (both included). Voided sales and purchases do not count. */
export async function cashFlow(db: Db, from: Ymd, to: Ymd): Promise<CashFlow> {
  const range = [dayStart(from), dayEnd(to)];
  const sum = async (sql: string) => (await db.query<{ v: number | null }>(sql, range))[0]?.v ?? 0;
  const entries = await db.query<{ entry_type: string; v: number }>(
    `SELECT entry_type, SUM(amount) AS v FROM cash_entries
     WHERE deleted = 0 AND entry_at BETWEEN ? AND ? GROUP BY entry_type`,
    range,
  );
  const entry = (type: string) => entries.find((e) => e.entry_type === type)?.v ?? 0;
  return {
    cashSales: await sum(
      `SELECT SUM(paid) AS v FROM sales WHERE deleted = 0 AND status = 'completed'
         AND payment_method = 'cash' AND sold_at BETWEEN ? AND ?`,
    ),
    dueCollected: await sum(
      `SELECT -SUM(amount) AS v FROM customer_ledger WHERE deleted = 0 AND entry_type = 'payment'
         AND method = 'cash' AND entry_at BETWEEN ? AND ?`,
    ),
    income: entry('income'),
    ownerDeposit: entry('owner_deposit'),
    paidToCompanies:
      (await sum(
        `SELECT SUM(paid) AS v FROM purchases WHERE deleted = 0 AND status = 'completed'
           AND purchased_at BETWEEN ? AND ?`,
      )) +
      (await sum(
        `SELECT -SUM(amount) AS v FROM supplier_ledger WHERE deleted = 0 AND entry_type = 'payment'
           AND COALESCE(method, 'cash') = 'cash' AND entry_at BETWEEN ? AND ?`,
      )),
    expenses: entry('expense'),
    ownerWithdraw: entry('owner_withdraw'),
    refunds: entry('sale_refund'),
    // A transfer is one mfs_transactions row; the shop drawer moves the opposite way.
    fromMfs: await sum(
      `SELECT -SUM(cash_delta) AS v FROM mfs_transactions WHERE deleted = 0
         AND txn_type = 'transfer' AND cash_delta < 0 AND txn_at BETWEEN ? AND ?`,
    ),
    toMfs: await sum(
      `SELECT SUM(cash_delta) AS v FROM mfs_transactions WHERE deleted = 0
         AND txn_type = 'transfer' AND cash_delta > 0 AND txn_at BETWEEN ? AND ?`,
    ),
    // Reversal rows carry the opposite sign, so a cancelled entry nets out.
    rechargeIn: await sum(
      `SELECT SUM(cash_delta) AS v FROM recharge_transactions WHERE deleted = 0
         AND txn_type = 'recharge' AND txn_at BETWEEN ? AND ?`,
    ),
    rechargeOut: await sum(
      `SELECT -SUM(cash_delta) AS v FROM recharge_transactions WHERE deleted = 0
         AND txn_type = 'buy' AND txn_at BETWEEN ? AND ?`,
    ),
  };
}

export interface DayCash {
  opening: number;
  flow: CashFlow;
  closing: number;
  /** The day the owner counted the cash drawer and typed the starting amount; null if never. */
  baseDate: Ymd | null;
}

const FIRST_DAY = '2000-01-01';

/** Opening cash is what was left the evening before, counted forward from the starting amount. */
export async function getDayCash(db: Db, day: Ymd): Promise<DayCash> {
  const raw = await getAllSettings(db);
  const baseDate = raw.cash_base_date || null;
  const baseAmount = Number(raw.cash_base_amount ?? 0) || 0;
  let opening: number;
  if (baseDate && day >= baseDate) {
    opening =
      baseAmount + (day > baseDate ? netCash(await cashFlow(db, baseDate, addDays(day, -1))) : 0);
  } else {
    opening = netCash(await cashFlow(db, FIRST_DAY, addDays(day, -1)));
  }
  const flow = await cashFlow(db, day, day);
  return { opening, flow, closing: opening + netCash(flow), baseDate };
}

/** "শুরুর ক্যাশ": the cash in the drawer at the start of `day`. Kept per computer. */
export async function setOpeningCash(db: Db, day: Ymd, amount: number): Promise<void> {
  if (!Number.isInteger(amount) || amount < 0) throw new RepoError('badAmount');
  await setSettings(db, { cash_base_date: day, cash_base_amount: String(amount) });
}
