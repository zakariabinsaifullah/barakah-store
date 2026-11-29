/** Reads the facts behind "আজকের সতর্কতা" and today's numbers. Local-only dismissals live here too. */
import type { Db } from '@/db/client';
import {
  type AlertFacts,
  EXPIRY_SOON_DAYS,
  type ExpiringBatch,
  type LicenseFact,
  type LimitFact,
  type MfsLowFact,
  type PromiseFact,
  type RechargeLowFact,
  type StockLevel,
} from '@/domain/alerts';
import { addDays, type Ymd } from '@/domain/dates';
import { returnsInRange } from './reportsRepo';
import { parseVisitDays } from './companiesRepo';
import { getAllSettings } from './settingsRepo';
import { getSyncState } from './syncRepo';

const PRODUCT_COLS =
  'p.id AS product_id, p.kind, p.name, p.strength, p.units_per_pack, p.base_unit, p.pack_unit';

export async function loadAlertFacts(
  db: Db,
  today: Ymd,
  backupStale: boolean,
): Promise<AlertFacts> {
  const batches = await db.query<ExpiringBatch>(
    `SELECT s.batch_id, s.batch_no, s.expiry_date, s.qty, ${PRODUCT_COLS}
     FROM v_batch_stock s JOIN products p ON p.id = s.product_id
     WHERE p.deleted = 0 AND p.is_active = 1 AND s.qty > 0
       AND s.expiry_date IS NOT NULL AND s.expiry_date <= ?
     ORDER BY s.expiry_date, p.name COLLATE NOCASE`,
    [addDays(today, EXPIRY_SOON_DAYS)],
  );
  const stock = await db.query<StockLevel>(
    // "qty" is what can still be sold: stock whose expiry has passed is not counted, so a
    // product with only expired stock shows as out. Batches below zero are reported too.
    `SELECT * FROM (
       SELECT ${PRODUCT_COLS}, p.reorder_level,
              COALESCE(SUM(CASE WHEN s.qty > 0 AND s.expiry_date IS NOT NULL AND s.expiry_date < ?
                THEN 0 ELSE s.qty END), 0) AS qty,
              COALESCE(SUM(CASE WHEN s.qty < 0 THEN s.qty END), 0) AS negative_qty
       FROM products p LEFT JOIN v_batch_stock s ON s.product_id = p.id
       WHERE p.deleted = 0 AND p.is_active = 1
       GROUP BY p.id
     ) x
     WHERE (x.reorder_level > 0 AND x.qty <= x.reorder_level) OR x.negative_qty < 0
     ORDER BY x.qty, x.name COLLATE NOCASE`,
    [today],
  );
  const promises = await db.query<PromiseFact>(
    `SELECT d.id AS promise_id, d.customer_id, c.name, c.phone, c.village,
            d.promised_date, d.amount, COALESCE(b.balance, 0) AS balance,
            CASE WHEN d.status = 'pending' AND d.promised_date < ? THEN 'missed'
                 ELSE d.status END AS status
     FROM due_promises d
     JOIN customers c ON c.id = d.customer_id AND c.deleted = 0 AND c.is_active = 1
     LEFT JOIN v_customer_balance b ON b.customer_id = c.id
     WHERE d.deleted = 0 AND COALESCE(b.balance, 0) > 0
       AND d.status IN ('pending', 'missed') AND d.promised_date BETWEEN ? AND ?
       -- An old missed promise is not news once the customer has made a newer one.
       AND NOT EXISTS (
         SELECT 1 FROM due_promises x WHERE x.customer_id = d.customer_id AND x.deleted = 0
           AND x.status = 'pending' AND x.promised_date >= ? AND x.created_at > d.created_at)`,
    [today, addDays(today, -60), today, today],
  );
  const overLimit = await db.query<LimitFact>(
    `SELECT c.id AS customer_id, c.name, c.phone, b.balance, c.credit_limit
     FROM customers c JOIN v_customer_balance b ON b.customer_id = c.id
     WHERE c.is_active = 1 AND c.credit_limit IS NOT NULL AND b.balance > c.credit_limit
     ORDER BY b.balance DESC`,
  );
  const srs = await db.query<{
    sr_id: string;
    company_id: string;
    name: string;
    phone: string | null;
    company_name: string;
    visit_days: string;
  }>(
    `SELECT s.id AS sr_id, s.company_id, s.name, s.phone, c.name AS company_name, s.visit_days
     FROM srs s JOIN companies c ON c.id = s.company_id AND c.deleted = 0 AND c.is_active = 1
     WHERE s.deleted = 0 AND s.is_active = 1 AND s.visit_days <> '[]'
     ORDER BY c.name COLLATE NOCASE`,
  );
  const licenses = await db.query<LicenseFact>(
    'SELECT id, name, number, expiry_date, remind_days_before FROM licenses WHERE deleted = 0',
  );
  const mfsLow = await db.query<MfsLowFact>(
    `SELECT a.id AS account_id, a.provider, a.label, COALESCE(b.balance, 0) AS balance
     FROM mfs_accounts a LEFT JOIN v_mfs_wallet_balance b ON b.account_id = a.id
     WHERE a.deleted = 0 AND a.is_active = 1 AND a.low_alert IS NOT NULL
       AND COALESCE(b.balance, 0) < a.low_alert`,
  );
  const rechargeLow = await db.query<RechargeLowFact>(
    `SELECT a.id AS account_id, a.operator, a.label, COALESCE(b.balance, 0) AS balance
     FROM recharge_accounts a LEFT JOIN v_recharge_balance b ON b.account_id = a.id
     WHERE a.deleted = 0 AND a.is_active = 1 AND a.low_alert IS NOT NULL
       AND COALESCE(b.balance, 0) < a.low_alert`,
  );
  const settings = await getAllSettings(db);
  const syncState = await getSyncState(db);
  const syncOn = settings.sync_enabled === '1' && !!settings.firebase_config;
  const lastSync = settings.last_sync_at ? Date.parse(settings.last_sync_at) : 0;
  return {
    batches,
    stock,
    promises,
    overLimit,
    licenses,
    clockWrong: syncOn && Math.abs(Number(syncState.clock_skew_ms) || 0) > 5 * 60_000,
    syncStale: syncOn && Date.now() - lastSync > 24 * 3_600_000,
    srs: srs.map((s) => ({ ...s, visit_days: parseVisitDays(s.visit_days) })),
    backupStale,
    mfsLow,
    rechargeLow,
  };
}

// ───────── "আজকের জন্য লুকান" ─────────

/** Keys hidden for today. */
export async function listDismissed(db: Db, today: Ymd): Promise<Set<string>> {
  const rows = await db.query<{ alert_key: string }>(
    'SELECT alert_key FROM dismissed_alerts WHERE until_date >= ?',
    [today],
  );
  return new Set(rows.map((r) => r.alert_key));
}

/** Hides one alert until tomorrow (and clears hides from earlier days). */
export async function dismissAlert(db: Db, key: string, today: Ymd): Promise<void> {
  await db.batch([
    { sql: 'DELETE FROM dismissed_alerts WHERE until_date < ?', params: [today] },
    {
      sql:
        'INSERT INTO dismissed_alerts(alert_key, until_date) VALUES (?, ?) ' +
        'ON CONFLICT(alert_key) DO UPDATE SET until_date = excluded.until_date',
      params: [key, today],
    },
  ]);
}

// ───────── today's numbers ─────────

export interface TodayNumbers {
  /** Completed sales today (paisa) and how many. */
  sales: number;
  saleCount: number;
  /** Sales minus what the goods cost. */
  profit: number;
  /** Cash that came in: cash sales + dues paid in cash − cash refunds. */
  cashIn: number;
  /** New due given today. */
  dueGiven: number;
  /** Dues collected today (any method). */
  dueCollected: number;
  /** Shop expenses typed into the cash book today. */
  expenses: number;
}

export async function getTodayNumbers(db: Db, today: Ymd): Promise<TodayNumbers> {
  const from = `${today}T00:00:00.000+06:00`;
  const to = `${today}T23:59:59.999+06:00`;
  const one = async (sql: string) =>
    (await db.query<Record<string, number | null>>(sql, [from, to]))[0] ?? {};

  const sales = await one(
    `SELECT COALESCE(SUM(total), 0) AS total, COUNT(*) AS n, COALESCE(SUM(due), 0) AS due
     FROM sales WHERE deleted = 0 AND status = 'completed' AND sold_at BETWEEN ? AND ?`,
  );
  // Counted the same way as the cash book: a voided cash sale stays in, and the money handed
  // back is in the refunds below.
  const cashSales = await one(
    `SELECT COALESCE(SUM(s.paid), 0) AS cash FROM sales s
     WHERE s.deleted = 0 AND s.payment_method = 'cash'
       AND (s.status = 'completed' OR EXISTS (
         SELECT 1 FROM cash_entries e WHERE e.deleted = 0 AND e.entry_type = 'sale_refund'
           AND e.category = 'sale_void' AND e.note = s.invoice_no))
       AND s.sold_at BETWEEN ? AND ?`,
  );
  // Goods brought back today come off today's sales and profit, as in the profit report.
  const returns = await returnsInRange(db, { from: today, to: today });
  const cost = await one(
    `SELECT COALESCE(SUM(i.cost_total), 0) AS cost
     FROM sale_items i JOIN sales s ON s.id = i.sale_id
     WHERE i.deleted = 0 AND s.deleted = 0 AND s.status = 'completed' AND s.sold_at BETWEEN ? AND ?`,
  );
  const paid = await one(
    `SELECT COALESCE(-SUM(amount), 0) AS total,
            COALESCE(-SUM(CASE WHEN method = 'cash' THEN amount END), 0) AS cash
     FROM customer_ledger
     WHERE deleted = 0 AND entry_type = 'payment' AND entry_at BETWEEN ? AND ?`,
  );
  const refunds = await one(
    `SELECT COALESCE(SUM(amount), 0) AS total FROM cash_entries
     WHERE deleted = 0 AND entry_type = 'sale_refund' AND entry_at BETWEEN ? AND ?`,
  );
  const expenses = await one(
    `SELECT COALESCE(SUM(amount), 0) AS total FROM cash_entries
     WHERE deleted = 0 AND entry_type = 'expense' AND entry_at BETWEEN ? AND ?`,
  );
  const n = (v: number | null | undefined) => v ?? 0;
  return {
    sales: n(sales.total) - returns.value,
    saleCount: n(sales.n),
    profit: n(sales.total) - returns.value - (n(cost.cost) - returns.cost),
    cashIn: n(cashSales.cash) + n(paid.cash) - n(refunds.total),
    dueGiven: n(sales.due),
    dueCollected: n(paid.total),
    expenses: n(expenses.total),
  };
}
