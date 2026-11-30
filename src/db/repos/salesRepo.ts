/**
 * Sales. A sale is saved in ONE atomic batch (sale + items + stock movements + due + invoice
 * counter) and is never edited afterwards: it can only be voided or have items returned.
 */
import type { Db, SqlValue } from '@/db/client';
import type { BatchStockRow, PaymentMethod, SaleItemRow, SaleRow } from '@/db/schema';
import { computeTotals, priceSplits, type PricedSplit, qtyForAmount } from '@/domain/cart';
import { toDhakaIso, type Ymd } from '@/domain/dates';
import { planLine } from '@/domain/fefo';
import { derivedId } from '@/domain/ids';
import { formatInvoiceNo } from '@/domain/invoiceNo';
import { mulDiv } from '@/domain/money';
import { MEASURED_UNITS } from '@/domain/qty';
import { likePattern } from '@/domain/search';
import { type RepoCtx, serial, SyncBatch } from './base';
import { getCustomer } from './customersRepo';
import { RepoError } from './errors';
import { getProduct, listBatches } from './productsRepo';
import { ensureSearchKeys, soundLike, soundsLike } from './searchRepo';

export interface SaleLineInput {
  productId: string;
  /** Base units. */
  qty: number;
  /** Set when the owner picked a batch by hand ("ব্যাচ বদলান"). */
  batchId?: string | null;
  /** Paisa off this line. */
  lineDiscount?: number;
  /**
   * "Sold by money" for goods kept by weight or volume: the paisa the customer pays for this
   * line. The quantity is worked out from it here (`qty` is then ignored) and the line is
   * charged exactly this.
   */
  amount?: number | null;
}

export interface SaleInput {
  customerId: string | null;
  lines: SaleLineInput[];
  /** Paisa off the whole sale. */
  discount: number;
  /** Paisa received now. Anything above the total is change and is not stored. */
  paid: number;
  paymentMethod: PaymentMethod;
  note?: string | null;
  /** "কবে দিবে" — only used when part of the sale stays due. */
  promiseDate?: Ymd | null;
  roundToTaka: boolean;
  /** The owner confirmed selling more than the recorded stock. */
  allowOversell?: boolean;
  /** Expired stock may be sold (setting "মেয়াদোত্তীর্ণ বিক্রি ব্লক করুন" is off). */
  allowExpired?: boolean;
}

export interface SaleResult {
  id: string;
  invoiceNo: string;
  total: number;
  due: number;
}

async function currentCounter(db: Db, deviceCode: string): Promise<number> {
  const rows = await db.query<{ last_no: number }>(
    'SELECT last_no FROM invoice_counters WHERE device_code = ?',
    [deviceCode],
  );
  return rows[0]?.last_no ?? 0;
}

/**
 * The counter is local-only, so restoring an old backup could rewind it. This moves it forward
 * to the highest number already used by this device. Run at start, after restore, after sync.
 */
export async function repairInvoiceCounter(db: Db, deviceCode: string): Promise<number> {
  const prefix = `${deviceCode}-`;
  const rows = await db.query<{ used: number | null }>(
    `SELECT MAX(CAST(substr(invoice_no, ?) AS INTEGER)) AS used
     FROM sales WHERE substr(invoice_no, 1, ?) = ?`,
    [prefix.length + 1, prefix.length, prefix],
  );
  const used = rows[0]?.used ?? 0;
  const last = await currentCounter(db, deviceCode);
  if (used > last) {
    await db.batch([
      {
        sql:
          'INSERT INTO invoice_counters(device_code, last_no) VALUES (?, ?) ' +
          'ON CONFLICT(device_code) DO UPDATE SET last_no = excluded.last_no',
        params: [deviceCode, used],
      },
    ]);
  }
  return Math.max(used, last);
}

export function createSale(
  ctx: RepoCtx,
  deviceCode: string,
  input: SaleInput,
  today: Ymd,
): Promise<SaleResult> {
  return serial(() => createSaleNow(ctx, deviceCode, input, today));
}

async function createSaleNow(
  ctx: RepoCtx,
  deviceCode: string,
  input: SaleInput,
  today: Ymd,
): Promise<SaleResult> {
  if (input.lines.length === 0) throw new RepoError('emptyCart');
  // Money is whole paisa, always. A fraction here would be stored as a decimal number.
  const money = [input.discount, input.paid, ...input.lines.map((l) => l.lineDiscount ?? 0)];
  if (money.some((n) => !Number.isSafeInteger(n) || n < 0)) throw new RepoError('badAmount');

  // Everything is re-read and re-priced here: the screen is never trusted for stock or prices.
  const stock = new Map<string, BatchStockRow[]>();
  const priced: { productId: string; split: PricedSplit }[] = [];
  for (const line of input.lines) {
    const product = await getProduct(ctx.db, line.productId);
    if (!product || !product.is_active) throw new RepoError('notFound');
    let batches = stock.get(product.id);
    if (!batches) {
      batches = await listBatches(ctx.db, product.id);
      stock.set(product.id, batches);
    }
    const options = { batchId: line.batchId, allowExpired: input.allowExpired };

    let qty = line.qty;
    const amount = line.amount ?? null;
    if (amount !== null) {
      // Sold by money: the weight is worked out here from the price of the batch in use.
      if (!Number.isSafeInteger(amount) || amount <= 0) throw new RepoError('badAmount');
      if (!MEASURED_UNITS.includes(product.base_unit)) throw new RepoError('badQty');
      const first = planLine(batches, 1, today, options);
      if (first.error) throw new RepoError(first.error);
      const batchInUse = first.splits[0]?.batch;
      qty = batchInUse
        ? qtyForAmount(amount, {
            mrpPerPack: batchInUse.mrp_per_pack,
            unitsPerPack: batchInUse.units_per_pack,
            measured: true,
          })
        : 0;
    }
    if (!Number.isInteger(qty) || qty <= 0) throw new RepoError('badQty');
    if (!product.allow_loose_sale && qty % product.units_per_pack !== 0) {
      throw new RepoError('packOnly');
    }
    const plan = planLine(batches, qty, today, options);
    if (plan.error) throw new RepoError(plan.error);
    if (plan.shortfall > 0 && !input.allowOversell) throw new RepoError('insufficientStock');
    for (const split of priceSplits(
      plan.splits,
      line.lineDiscount ?? 0,
      product.loose_price,
      amount,
    )) {
      priced.push({ productId: product.id, split });
    }
    // The same product may be on two lines: the second one sees what the first one took.
    for (const s of plan.splits) s.batch.qty -= s.qty;
  }

  const subtotal = priced.reduce((sum, p) => sum + p.split.lineTotal, 0);
  const totals = computeTotals(subtotal, input.discount, input.roundToTaka);
  const paid = Math.min(Math.max(0, input.paid), totals.total);
  const due = totals.total - paid;
  if (!Number.isInteger(paid)) throw new RepoError('badAmount');
  if (input.customerId && !(await getCustomer(ctx.db, input.customerId))) {
    throw new RepoError('notFound');
  }
  if (due > 0 && !input.customerId) throw new RepoError('walkInNoDue');

  const next = (await currentCounter(ctx.db, deviceCode)) + 1;
  const invoiceNo = formatInvoiceNo(deviceCode, next);
  const at = toDhakaIso(ctx.now());

  const batch = new SyncBatch(ctx);
  // Fails the whole batch (NOT NULL) if another save used this number in the meantime.
  batch.local({
    sql: `INSERT INTO invoice_counters(device_code, last_no) VALUES (?, ?)
          ON CONFLICT(device_code) DO UPDATE SET last_no =
            CASE WHEN invoice_counters.last_no = excluded.last_no - 1 THEN excluded.last_no END`,
    params: [deviceCode, next],
  });
  const saleId = batch.insert('sales', {
    invoice_no: invoiceNo,
    customer_id: input.customerId,
    sold_at: at,
    subtotal: totals.subtotal,
    discount: totals.discount,
    round_off: totals.roundOff,
    total: totals.total,
    paid,
    due,
    payment_method: input.paymentMethod,
    status: 'completed',
    note: input.note?.trim() || null,
  });
  for (const { productId, split } of priced) {
    batch.insert('sale_items', {
      sale_id: saleId,
      product_id: productId,
      batch_id: split.batchId,
      qty: split.qty,
      units_per_pack: split.unitsPerPack,
      mrp_per_pack: split.mrpPerPack,
      line_total: split.lineTotal,
      line_discount: split.discount,
      cost_total: split.costTotal,
    });
    batch.insert('stock_movements', {
      batch_id: split.batchId,
      product_id: productId,
      qty: -split.qty,
      type: 'sale',
      ref_type: 'sale',
      ref_id: saleId,
      moved_at: at,
    });
  }
  if (due > 0 && input.customerId) {
    batch.insert('customer_ledger', {
      customer_id: input.customerId,
      entry_type: 'sale_due',
      amount: due,
      ref_type: 'sale',
      ref_id: saleId,
      entry_at: at,
    });
    if (input.promiseDate) {
      batch.insert('due_promises', {
        // A fixed id, so voiding the sale can find and cancel its promise.
        id: derivedId(saleId, 'promise'),
        customer_id: input.customerId,
        promised_date: input.promiseDate,
        amount: due,
        status: 'pending',
      });
    }
  }
  await batch.commit();
  return { id: saleId, invoiceNo, total: totals.total, due };
}

// ───────── reading ─────────

export async function countSales(db: Db): Promise<number> {
  const rows = await db.query<{ n: number }>('SELECT COUNT(*) AS n FROM sales');
  return rows[0]?.n ?? 0;
}

export interface SaleListRow extends SaleRow {
  customer_name: string | null;
  customer_phone: string | null;
  item_count: number;
}

const SALE_SQL = `
  SELECT s.*, c.name AS customer_name, c.phone AS customer_phone,
    (SELECT COUNT(*) FROM sale_items i WHERE i.sale_id = s.id AND i.deleted = 0) AS item_count
  FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
  WHERE s.deleted = 0`;

export interface SaleListOpts {
  /** Dhaka calendar dates, inclusive. */
  from?: Ymd;
  to?: Ymd;
  customerId?: string;
  status?: 'completed' | 'void';
  search?: string;
  limit?: number;
}

/** The WHERE part shared by the list and its totals. */
async function saleFilters(
  db: Db,
  opts: SaleListOpts,
): Promise<{ sql: string; params: SqlValue[] }> {
  let sql = '';
  const params: SqlValue[] = [];
  if (opts.from) {
    sql += ' AND s.sold_at >= ?';
    params.push(`${opts.from}T00:00:00.000+06:00`);
  }
  if (opts.to) {
    sql += ' AND s.sold_at <= ?';
    params.push(`${opts.to}T23:59:59.999+06:00`);
  }
  if (opts.customerId) {
    sql += ' AND s.customer_id = ?';
    params.push(opts.customerId);
  }
  if (opts.status) {
    sql += ' AND s.status = ?';
    params.push(opts.status);
  }
  if (opts.search?.trim()) {
    const like = likePattern(opts.search);
    await ensureSearchKeys(db);
    sql += ` AND (s.invoice_no LIKE ? ESCAPE '\\' OR c.search_text LIKE ? ESCAPE '\\'
      OR ${soundsLike('c.id')})`;
    params.push(like, like, soundLike(opts.search));
  }
  return { sql, params };
}

/** The newest sales first, at most `limit` (1000) rows. Use `salesSummary` for the totals. */
export async function listSales(db: Db, opts: SaleListOpts = {}): Promise<SaleListRow[]> {
  const filter = await saleFilters(db, opts);
  return db.query<SaleListRow>(
    `${SALE_SQL}${filter.sql} ORDER BY s.sold_at DESC, s.id DESC LIMIT ?`,
    [...filter.params, opts.limit ?? SALE_LIST_LIMIT],
  );
}

export const SALE_LIST_LIMIT = 1000;

/** Count, total and due of ALL matching completed sales, however many rows the list shows. */
export async function salesSummary(
  db: Db,
  opts: SaleListOpts = {},
): Promise<{ count: number; total: number; due: number }> {
  const filter = await saleFilters(db, opts);
  const rows = await db.query<{ count: number; total: number | null; due: number | null }>(
    `SELECT COUNT(*) AS count, SUM(s.total) AS total, SUM(s.due) AS due
     FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
     WHERE s.deleted = 0 AND s.status = 'completed'${filter.sql}`,
    filter.params,
  );
  return { count: rows[0]?.count ?? 0, total: rows[0]?.total ?? 0, due: rows[0]?.due ?? 0 };
}

export interface SaleItemDetail extends SaleItemRow {
  product_name: string;
  strength: string | null;
  base_unit: string;
  pack_unit: string | null;
  batch_no: string | null;
  expiry_date: Ymd | null;
  /** Base units already taken back from the customer. */
  returned_qty: number;
}

export interface SaleDetail {
  sale: SaleListRow;
  items: SaleItemDetail[];
}

export async function getSale(db: Db, id: string): Promise<SaleDetail | null> {
  const sales = await db.query<SaleListRow>(`${SALE_SQL} AND s.id = ?`, [id]);
  const sale = sales[0];
  if (!sale) return null;
  const items = await db.query<SaleItemDetail>(
    `SELECT i.*, p.name AS product_name, p.strength, p.base_unit, p.pack_unit,
            b.batch_no, b.expiry_date,
            COALESCE((SELECT SUM(m.qty) FROM stock_movements m
               WHERE m.type = 'customer_return' AND m.ref_type = 'sale_item'
                 AND m.ref_id = i.id AND m.deleted = 0), 0) AS returned_qty
     FROM sale_items i
     LEFT JOIN products p ON p.id = i.product_id
     LEFT JOIN batches b ON b.id = i.batch_id
     WHERE i.sale_id = ? AND i.deleted = 0
     ORDER BY i.id`,
    [id],
  );
  return { sale, items };
}

// ───────── void and return ─────────

/** Voids a sale: stock comes back and the due it created is cancelled. Nothing is deleted. */
export function voidSale(ctx: RepoCtx, saleId: string, reason: string): Promise<void> {
  return serial(() => voidSaleNow(ctx, saleId, reason));
}

async function voidSaleNow(ctx: RepoCtx, saleId: string, reason: string): Promise<void> {
  const detail = await getSale(ctx.db, saleId);
  if (!detail) throw new RepoError('notFound');
  const { sale, items } = detail;
  if (sale.status !== 'completed') throw new RepoError('alreadyVoid');
  if (items.some((i) => i.returned_qty > 0)) throw new RepoError('hasReturns');
  const at = toDhakaIso(ctx.now());

  const batch = new SyncBatch(ctx);
  batch.update('sales', sale.id, { status: 'void', void_reason: reason.trim() || null });
  // Reversal rows get ids worked out from the original rows: if two computers void the same
  // sale while offline, both write the same rows and the stock/due come back only once.
  for (const item of items) {
    batch.insert('stock_movements', {
      id: derivedId(item.id, 'void'),
      batch_id: item.batch_id,
      product_id: item.product_id,
      qty: item.qty,
      type: 'sale_void',
      ref_type: 'sale',
      ref_id: sale.id,
      moved_at: at,
    });
  }
  if (sale.due > 0 && sale.customer_id) {
    batch.insert('customer_ledger', {
      id: derivedId(sale.id, 'void'),
      customer_id: sale.customer_id,
      entry_type: 'sale_void',
      amount: -sale.due,
      ref_type: 'sale',
      ref_id: sale.id,
      entry_at: at,
    });
  }
  if (sale.paid > 0 && sale.payment_method === 'cash') {
    // The money goes back out of the drawer NOW. The sale stays in the cash book on the day it
    // was sold (see cashFlow), so a day that was already counted never changes afterwards.
    batch.insert('cash_entries', {
      id: derivedId(sale.id, 'void-cash'),
      entry_type: 'sale_refund',
      category: SALE_VOID_CATEGORY,
      amount: sale.paid,
      entry_at: at,
      note: sale.invoice_no,
    });
  }
  // The "will pay on" promise made with this sale has nothing left to promise.
  const promiseId = derivedId(sale.id, 'promise');
  const promise = await ctx.db.query<{ id: string }>(
    "SELECT id FROM due_promises WHERE id = ? AND deleted = 0 AND status IN ('pending', 'missed')",
    [promiseId],
  );
  if (promise[0]) batch.update('due_promises', promiseId, { status: 'cancelled' });
  await batch.commit();
}

/** Category of the cash-book row written when a cash sale is voided. */
export const SALE_VOID_CATEGORY = 'sale_void';

/** Money value of returning `qty` units of one sale item (its share of discount and rounding). */
export function returnValue(
  sale: Pick<SaleRow, 'subtotal' | 'total'>,
  item: Pick<SaleItemRow, 'line_total' | 'qty'>,
  qty: number,
): number {
  const share = mulDiv(item.line_total, qty, item.qty);
  return sale.subtotal > 0 ? mulDiv(share, sale.total, sale.subtotal) : 0;
}

/**
 * How the money for returned items goes back:
 * - auto: taken off what the customer owes first; anything beyond that is paid back in cash;
 * - credit: all of it is taken off the due (can leave the customer in advance);
 * - cash: all of it is paid back in cash.
 */
export type RefundMode = 'auto' | 'cash' | 'credit';

/** Splits a refund between "off the due" and "cash back". */
export function splitRefund(
  value: number,
  mode: RefundMode,
  owed: number,
): { credit: number; cash: number } {
  const credit =
    mode === 'cash' ? 0 : mode === 'credit' ? value : Math.min(value, Math.max(owed, 0));
  return { credit, cash: value - credit };
}

/**
 * Customer returns some items. Stock goes back to the same batch; the money is either
 * refunded in cash or credited against the customer's due. Returns the refunded value.
 */
export function returnSaleItems(
  ctx: RepoCtx,
  saleId: string,
  lines: { saleItemId: string; qty: number }[],
  refund: RefundMode,
): Promise<number> {
  return serial(() => returnSaleItemsNow(ctx, saleId, lines, refund));
}

async function returnSaleItemsNow(
  ctx: RepoCtx,
  saleId: string,
  lines: { saleItemId: string; qty: number }[],
  refund: RefundMode,
): Promise<number> {
  const detail = await getSale(ctx.db, saleId);
  if (!detail) throw new RepoError('notFound');
  const { sale, items } = detail;
  if (sale.status !== 'completed') throw new RepoError('alreadyVoid');
  if (refund === 'credit' && !sale.customer_id) throw new RepoError('walkInCashOnly');
  const wanted = lines.filter((l) => l.qty !== 0);
  if (wanted.length === 0) throw new RepoError('badQty');
  const at = toDhakaIso(ctx.now());

  const batch = new SyncBatch(ctx);
  let value = 0;
  for (const line of wanted) {
    const item = items.find((i) => i.id === line.saleItemId);
    if (!item) throw new RepoError('notFound');
    if (!Number.isInteger(line.qty) || line.qty < 0 || line.qty > item.qty - item.returned_qty) {
      throw new RepoError('returnTooMuch');
    }
    // Valued as "everything returned so far" minus "what was returned before", so several
    // small returns can never add up to more than the line was sold for.
    value +=
      returnValue(sale, item, item.returned_qty + line.qty) -
      returnValue(sale, item, item.returned_qty);
    batch.insert('stock_movements', {
      batch_id: item.batch_id,
      product_id: item.product_id,
      qty: line.qty,
      type: 'customer_return',
      ref_type: 'sale_item',
      ref_id: item.id,
      moved_at: at,
    });
  }
  // A walk-in customer has no account, so the refund can only be cash.
  const customer = sale.customer_id ? await getCustomer(ctx.db, sale.customer_id) : null;
  const split = splitRefund(value, customer ? refund : 'cash', customer?.balance ?? 0);
  if (split.credit > 0 && sale.customer_id) {
    batch.insert('customer_ledger', {
      customer_id: sale.customer_id,
      entry_type: 'return_credit',
      amount: -split.credit,
      ref_type: 'sale',
      ref_id: sale.id,
      entry_at: at,
    });
  }
  if (split.cash > 0) {
    batch.insert('cash_entries', {
      entry_type: 'sale_refund',
      category: 'sale_refund',
      amount: split.cash,
      entry_at: at,
      note: sale.invoice_no,
    });
  }
  await batch.commit();
  return value;
}
