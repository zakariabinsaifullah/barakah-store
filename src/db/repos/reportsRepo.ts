/** Report queries. They only read; money maths that needs rounding is done in TypeScript. */
import type { Db } from '@/db/client';
import { addDays, daysBetween, dhakaDateOf, type Ymd } from '@/domain/dates';
import { mulDiv } from '@/domain/money';
import { cashFlow, type CashFlow, dayEnd, dayStart, netCash } from './cashRepo';
import { nonCashCosts } from './costsRepo';
import { returnValue } from './salesRepo';

export interface Range {
  from: Ymd;
  to: Ymd;
}
const bounds = (r: Range) => [dayStart(r.from), dayEnd(r.to)];

export interface Units {
  units_per_pack: number;
  base_unit: string;
  pack_unit: string | null;
}

// ───────── 1. sales ─────────

export interface SalesReportRow {
  label: string;
  count: number;
  total: number;
  cash: number;
  bkash: number;
  nagad: number;
  rocket: number;
  /** Card and any other way of paying. */
  other: number;
  due: number;
}

export async function salesReport(
  db: Db,
  range: Range,
  by: 'day' | 'month' | 'device',
): Promise<SalesReportRow[]> {
  const label =
    by === 'day'
      ? 'substr(s.sold_at, 1, 10)'
      : by === 'month'
        ? 'substr(s.sold_at, 1, 7)'
        : "COALESCE(d.name, '—')";
  const method = (m: string) =>
    `COALESCE(SUM(CASE WHEN s.payment_method = '${m}' THEN s.paid END), 0)`;
  return db.query<SalesReportRow>(
    `SELECT ${label} AS label, COUNT(*) AS count, SUM(s.total) AS total,
            ${method('cash')} AS cash, ${method('bkash')} AS bkash, ${method('nagad')} AS nagad,
            ${method('rocket')} AS rocket,
            COALESCE(SUM(CASE WHEN s.payment_method NOT IN ('cash', 'bkash', 'nagad', 'rocket')
              THEN s.paid END), 0) AS other,
            SUM(s.due) AS due
     FROM sales s LEFT JOIN devices d ON d.id = s.device_id
     WHERE s.deleted = 0 AND s.status = 'completed' AND s.sold_at BETWEEN ? AND ?
     GROUP BY label ORDER BY label ${by === 'device' ? '' : 'DESC'}`,
    bounds(range),
  );
}

// ───────── 2. profit and loss ─────────

/** Value and cost of goods customers returned in the range. */
export async function returnsInRange(
  db: Db,
  range: Range,
): Promise<{ value: number; cost: number }> {
  const rows = await db.query<{
    qty: number;
    item_qty: number;
    line_total: number;
    cost_total: number;
    subtotal: number;
    total: number;
  }>(
    `SELECT m.qty, i.qty AS item_qty, i.line_total, i.cost_total, s.subtotal, s.total
     FROM stock_movements m
     JOIN sale_items i ON i.id = m.ref_id
     JOIN sales s ON s.id = i.sale_id
     WHERE m.deleted = 0 AND m.type = 'customer_return' AND m.ref_type = 'sale_item'
       AND m.moved_at BETWEEN ? AND ?`,
    bounds(range),
  );
  let value = 0;
  let cost = 0;
  for (const r of rows) {
    value += returnValue(r, { line_total: r.line_total, qty: r.item_qty }, r.qty);
    cost += mulDiv(r.cost_total, r.qty, r.item_qty);
  }
  return { value, cost };
}

export interface ProfitLoss {
  sales: number;
  returns: number;
  /** Cost of what was sold, minus the cost of what came back. */
  cost: number;
  grossProfit: number;
  otherIncome: number;
  expenses: { category: string; amount: number }[];
  totalExpenses: number;
  netProfit: number;
}

export async function profitLoss(db: Db, range: Range): Promise<ProfitLoss> {
  const b = bounds(range);
  const one = async (sql: string) => (await db.query<{ v: number | null }>(sql, b))[0]?.v ?? 0;
  const sales = await one(
    `SELECT SUM(total) AS v FROM sales
     WHERE deleted = 0 AND status = 'completed' AND sold_at BETWEEN ? AND ?`,
  );
  const soldCost = await one(
    `SELECT SUM(i.cost_total) AS v FROM sale_items i JOIN sales s ON s.id = i.sale_id
     WHERE i.deleted = 0 AND s.deleted = 0 AND s.status = 'completed' AND s.sold_at BETWEEN ? AND ?`,
  );
  const returns = await returnsInRange(db, range);
  const otherIncome = await one(
    `SELECT SUM(amount) AS v FROM cash_entries
     WHERE deleted = 0 AND entry_type = 'income' AND entry_at BETWEEN ? AND ?`,
  );
  const expenses = await db.query<{ category: string; amount: number }>(
    `SELECT category, SUM(amount) AS amount FROM cash_entries
     WHERE deleted = 0 AND entry_type = 'expense' AND entry_at BETWEEN ? AND ?
     GROUP BY category ORDER BY amount DESC`,
    b,
  );
  // Bills paid from outside the shop's cash (see costsRepo) are expenses too.
  for (const extra of await nonCashCosts(db, range.from, range.to)) {
    const same = expenses.find((e) => e.category === extra.category);
    if (same) same.amount += extra.amount;
    else expenses.push({ ...extra });
  }
  expenses.sort((x, y) => y.amount - x.amount);
  const cost = soldCost - returns.cost;
  const grossProfit = sales - returns.value - cost;
  const totalExpenses = expenses.reduce((s, e) => s + e.amount, 0);
  return {
    sales,
    returns: returns.value,
    cost,
    grossProfit,
    otherIncome,
    expenses,
    totalExpenses,
    netProfit: grossProfit + otherIncome - totalExpenses,
  };
}

// ───────── 3. stock ─────────

export interface StockReportRow extends Units {
  product_id: string;
  kind: 'medicine' | 'variety';
  name: string;
  strength: string | null;
  company_name: string | null;
  qty: number;
  costValue: number;
  mrpValue: number;
}

export async function stockReport(db: Db): Promise<StockReportRow[]> {
  const batches = await db.query<
    Omit<StockReportRow, 'costValue' | 'mrpValue'> & {
      mrp_per_pack: number;
      purchase_price_per_pack: number;
      b_units: number;
    }
  >(
    `SELECT p.id AS product_id, p.kind, p.name, p.strength, c.name AS company_name,
            p.units_per_pack, p.base_unit, p.pack_unit, s.qty,
            s.mrp_per_pack, s.purchase_price_per_pack, s.units_per_pack AS b_units
     FROM v_batch_stock s
     JOIN products p ON p.id = s.product_id
     LEFT JOIN companies c ON c.id = p.company_id
     WHERE p.deleted = 0 AND p.is_active = 1 AND s.qty > 0
     ORDER BY COALESCE(c.name, 'zzz') COLLATE NOCASE, p.name COLLATE NOCASE`,
  );
  const byProduct = new Map<string, StockReportRow>();
  for (const b of batches) {
    const row = byProduct.get(b.product_id) ?? { ...b, qty: 0, costValue: 0, mrpValue: 0 };
    row.qty += b.qty;
    row.costValue += mulDiv(b.qty, b.purchase_price_per_pack, b.b_units);
    row.mrpValue += mulDiv(b.qty, b.mrp_per_pack, b.b_units);
    byProduct.set(b.product_id, row);
  }
  return [...byProduct.values()];
}

// ───────── 4. expiry ─────────

export interface ExpiryReportRow extends Units {
  product_id: string;
  kind: 'medicine' | 'variety';
  name: string;
  strength: string | null;
  batch_no: string | null;
  expiry_date: Ymd;
  /** Negative = already expired. */
  days: number;
  qty: number;
  costValue: number;
}

export async function expiryReport(
  db: Db,
  today: Ymd,
  withinDays = 90,
): Promise<ExpiryReportRow[]> {
  const rows = await db.query<
    Omit<ExpiryReportRow, 'days' | 'costValue'> & {
      purchase_price_per_pack: number;
      b_units: number;
    }
  >(
    `SELECT p.id AS product_id, p.kind, p.name, p.strength, s.batch_no, s.expiry_date, s.qty,
            p.units_per_pack, p.base_unit, p.pack_unit, s.purchase_price_per_pack,
            s.units_per_pack AS b_units
     FROM v_batch_stock s JOIN products p ON p.id = s.product_id
     WHERE p.deleted = 0 AND s.qty > 0 AND s.expiry_date IS NOT NULL AND s.expiry_date <= ?
     ORDER BY s.expiry_date, p.name COLLATE NOCASE`,
    [addDays(today, withinDays)],
  );
  return rows.map((r) => ({
    ...r,
    days: daysBetween(today, r.expiry_date),
    costValue: mulDiv(r.qty, r.purchase_price_per_pack, r.b_units),
  }));
}

// ───────── 5. dues ─────────

export interface DuesRow {
  customer_id: string;
  name: string;
  phone: string | null;
  village: string | null;
  balance: number;
  /** Last payment, or when the due started if they never paid. */
  since: Ymd;
  days: number;
}

export async function duesReport(db: Db, today: Ymd): Promise<DuesRow[]> {
  const rows = await db.query<{
    customer_id: string;
    name: string;
    phone: string | null;
    village: string | null;
    balance: number;
    last_payment_at: string | null;
    first_at: string | null;
  }>(
    `SELECT c.id AS customer_id, c.name, c.phone, c.village, b.balance, b.last_payment_at,
            (SELECT MIN(l.entry_at) FROM customer_ledger l
              WHERE l.customer_id = c.id AND l.deleted = 0) AS first_at
     FROM customers c JOIN v_customer_balance b ON b.customer_id = c.id
     WHERE c.is_active = 1 AND b.balance > 0
     ORDER BY b.balance DESC`,
  );
  return rows.map((r) => {
    const since = dhakaDateOf(r.last_payment_at ?? r.first_at ?? `${today}T00:00:00+06:00`);
    return { ...r, since, days: Math.max(0, daysBetween(since, today)) };
  });
}

// ───────── 6. payable ─────────

export async function payableReport(
  db: Db,
): Promise<{ company_id: string; name: string; balance: number }[]> {
  return db.query(
    `SELECT c.id AS company_id, c.name, b.balance
     FROM companies c JOIN v_supplier_balance b ON b.company_id = c.id
     WHERE b.balance <> 0 ORDER BY b.balance DESC`,
  );
}

// ───────── 7. best and slow sellers ─────────

export interface ProductSalesRow extends Units {
  product_id: string;
  kind: 'medicine' | 'variety';
  name: string;
  strength: string | null;
  qty: number;
  total: number;
  profit: number;
}

export async function topProducts(db: Db, range: Range, limit = 50): Promise<ProductSalesRow[]> {
  return db.query<ProductSalesRow>(
    // What the product really brought in: each line takes its share of the memo's discount and
    // rounding, and whatever the customer brought back is left out. Whole-number arithmetic,
    // rounded half up to the paisa.
    `SELECT p.id AS product_id, p.kind, p.name, p.strength, p.units_per_pack, p.base_unit, p.pack_unit,
            SUM(x.net) AS qty, SUM(x.value) AS total, SUM(x.value - x.cost) AS profit
     FROM (
       SELECT n.product_id, n.net,
              CASE WHEN n.subtotal > 0 AND n.qty > 0
                THEN CAST((n.line_total * n.total * n.net + n.subtotal * n.qty / 2)
                          / (n.subtotal * n.qty) AS INTEGER)
                ELSE 0 END AS value,
              CASE WHEN n.qty > 0
                THEN CAST((n.cost_total * n.net + n.qty / 2) / n.qty AS INTEGER)
                ELSE 0 END AS cost
       FROM (
         SELECT i.product_id, i.qty, i.line_total, i.cost_total, s.subtotal, s.total,
                i.qty - COALESCE((SELECT SUM(m.qty) FROM stock_movements m
                  WHERE m.deleted = 0 AND m.type = 'customer_return'
                    AND m.ref_type = 'sale_item' AND m.ref_id = i.id), 0) AS net
         FROM sale_items i JOIN sales s ON s.id = i.sale_id
         WHERE i.deleted = 0 AND s.deleted = 0 AND s.status = 'completed'
           AND s.sold_at BETWEEN ? AND ?
       ) n
     ) x
     JOIN products p ON p.id = x.product_id
     GROUP BY p.id HAVING SUM(x.net) > 0 ORDER BY total DESC LIMIT ?`,
    [...bounds(range), limit],
  );
}

export interface SlowRow extends Units {
  product_id: string;
  kind: 'medicine' | 'variety';
  name: string;
  strength: string | null;
  qty: number;
  last_sold_at: string | null;
}

/** Products that are in stock but have not sold for `days` days. */
export async function slowProducts(db: Db, today: Ymd, days = 60): Promise<SlowRow[]> {
  return db.query<SlowRow>(
    `SELECT p.id AS product_id, p.kind, p.name, p.strength, p.units_per_pack, p.base_unit, p.pack_unit,
            v.qty,
            (SELECT MAX(s.sold_at) FROM sale_items i JOIN sales s ON s.id = i.sale_id
              WHERE i.product_id = p.id AND s.status = 'completed' AND s.deleted = 0) AS last_sold_at
     FROM products p JOIN v_product_stock v ON v.product_id = p.id
     WHERE p.deleted = 0 AND p.is_active = 1 AND v.qty > 0
       AND NOT EXISTS (
         SELECT 1 FROM sale_items i JOIN sales s ON s.id = i.sale_id
         WHERE i.product_id = p.id AND s.status = 'completed' AND s.deleted = 0 AND s.sold_at >= ?)
     ORDER BY v.qty DESC`,
    [dayStart(addDays(today, -days))],
  );
}

// ───────── 8. stock movements ─────────

export interface MovementReportRow extends Units {
  id: string;
  moved_at: string;
  name: string;
  strength: string | null;
  batch_no: string | null;
  type: string;
  qty: number;
}

export async function movementsReport(
  db: Db,
  range: Range,
  limit = 3000,
): Promise<MovementReportRow[]> {
  return db.query<MovementReportRow>(
    `SELECT m.id, m.moved_at, p.name, p.strength, b.batch_no, m.type, m.qty,
            p.units_per_pack, p.base_unit, p.pack_unit
     FROM stock_movements m
     JOIN products p ON p.id = m.product_id
     LEFT JOIN batches b ON b.id = m.batch_id
     WHERE m.deleted = 0 AND m.moved_at BETWEEN ? AND ?
     ORDER BY m.moved_at DESC, m.id DESC LIMIT ?`,
    [...bounds(range), limit],
  );
}

// ───────── 9. cash book ─────────

export interface CashBookRow extends CashFlow {
  day: Ymd;
  net: number;
}

/** One line per day, newest first. Days with no cash movement are left out. */
export async function cashBookReport(db: Db, range: Range): Promise<CashBookRow[]> {
  const rows: CashBookRow[] = [];
  const span = Math.min(daysBetween(range.from, range.to), 366);
  for (let i = span; i >= 0; i -= 1) {
    const day = addDays(range.from, i);
    const flow = await cashFlow(db, day, day);
    if (Object.values(flow).some((v) => v !== 0)) rows.push({ day, ...flow, net: netCash(flow) });
  }
  return rows;
}

// ───────── 10. purchases ─────────

export interface PurchaseReportRow {
  label: string;
  count: number;
  total: number;
  paid: number;
  due: number;
}

export async function purchasesReport(
  db: Db,
  range: Range,
  by: 'day' | 'month' | 'company',
): Promise<PurchaseReportRow[]> {
  const label =
    by === 'day'
      ? 'substr(p.purchased_at, 1, 10)'
      : by === 'month'
        ? 'substr(p.purchased_at, 1, 7)'
        : 'c.name';
  return db.query<PurchaseReportRow>(
    `SELECT ${label} AS label, COUNT(*) AS count, SUM(p.total) AS total, SUM(p.paid) AS paid,
            SUM(p.due) AS due
     FROM purchases p JOIN companies c ON c.id = p.company_id
     WHERE p.deleted = 0 AND p.status = 'completed' AND p.purchased_at BETWEEN ? AND ?
     GROUP BY label ORDER BY ${by === 'company' ? 'total DESC' : 'label DESC'}`,
    bounds(range),
  );
}
