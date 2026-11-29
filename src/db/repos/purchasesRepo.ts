/**
 * Purchases from companies ("মাল কেনা"), what the shop owes them, returns and order lists.
 * Like sales, a purchase is saved in one atomic batch and is never edited: only voided.
 */
import type { Db, SqlValue } from '@/db/client';
import type { PaymentMethod, PurchaseItemRow, PurchaseRow, SupplierLedgerRow } from '@/db/schema';
import { isValidYmd, toDhakaIso, type Ymd } from '@/domain/dates';
import { derivedId } from '@/domain/ids';
import { mulDiv } from '@/domain/money';
import { suggestOrderQty } from '@/domain/order';
import { likePattern } from '@/domain/search';
import { type RepoCtx, serial, SyncBatch } from './base';
import { type CompanyGroup, getCompany } from './companiesRepo';
import { RepoError } from './errors';
import { getProduct } from './productsRepo';
import { ensureSearchKeys, soundLike, soundsLike } from './searchRepo';

export interface PurchaseLineInput {
  productId: string;
  batchNo: string | null;
  expiryDate: Ymd | null;
  /** Base units bought (packs × units per pack). */
  qty: number;
  /** Base units given free. */
  freeQty: number;
  /** Paisa per pack. */
  costPerPack: number;
  mrpPerPack: number;
}

export interface PurchaseInput {
  companyId: string;
  srId: string | null;
  supplierInvoiceNo: string | null;
  lines: PurchaseLineInput[];
  discount: number;
  /** Paisa paid to the company now. */
  paid: number;
  note?: string | null;
  /** "নতুন দাম পণ্যে সেভ করুন": copy the cost and MRP onto the products. */
  updatePrices: boolean;
}

export async function createPurchase(ctx: RepoCtx, input: PurchaseInput): Promise<string> {
  if (input.lines.length === 0) throw new RepoError('emptyCart');
  // Money is whole paisa, always.
  if ([input.discount, input.paid].some((n) => !Number.isSafeInteger(n) || n < 0)) {
    throw new RepoError('badAmount');
  }
  if (!(await getCompany(ctx.db, input.companyId))) throw new RepoError('notFound');
  const at = toDhakaIso(ctx.now());
  const batch = new SyncBatch(ctx);
  // The id is needed by the batches before the purchase row itself is written.
  const purchaseId = batch.insert('purchases', {
    company_id: input.companyId,
    sr_id: input.srId || null,
    supplier_invoice_no: input.supplierInvoiceNo?.trim() || null,
    purchased_at: at,
    subtotal: 0,
    total: 0,
    paid: 0,
    due: 0,
    status: 'completed',
    note: input.note?.trim() || null,
  });

  let subtotal = 0;
  const newBatches = new Map<string, string>();
  for (const line of input.lines) {
    const product = await getProduct(ctx.db, line.productId);
    if (!product) throw new RepoError('notFound');
    const ints = [line.qty, line.freeQty, line.costPerPack, line.mrpPerPack];
    if (ints.some((n) => !Number.isInteger(n) || n < 0) || line.qty + line.freeQty <= 0) {
      throw new RepoError('badQty');
    }
    if (line.expiryDate && !isValidYmd(line.expiryDate)) throw new RepoError('badExpiry');
    if (product.track_expiry && !line.expiryDate) throw new RepoError('expiryRequired');
    const batchNo = line.batchNo?.trim() || null;
    const expiry = line.expiryDate ?? null;

    // Same batch number, expiry AND prices = the same physical batch: stock is added to it.
    // A different MRP or cost gets its own batch, so new stock never sells at an old price.
    const key = `${product.id}|${batchNo ?? ''}|${expiry ?? ''}|${line.mrpPerPack}|${line.costPerPack}`;
    let batchId = newBatches.get(key);
    if (!batchId) {
      const existing = await ctx.db.query<{ id: string }>(
        `SELECT id FROM batches WHERE deleted = 0 AND product_id = ?
           AND COALESCE(batch_no, '') = ? AND COALESCE(expiry_date, '') = ?
           AND mrp_per_pack = ? AND purchase_price_per_pack = ? AND units_per_pack = ?
         ORDER BY id LIMIT 1`,
        [
          product.id,
          batchNo ?? '',
          expiry ?? '',
          line.mrpPerPack,
          line.costPerPack,
          product.units_per_pack,
        ],
      );
      batchId =
        existing[0]?.id ??
        batch.insert('batches', {
          product_id: product.id,
          batch_no: batchNo,
          expiry_date: expiry,
          units_per_pack: product.units_per_pack,
          mrp_per_pack: line.mrpPerPack,
          purchase_price_per_pack: line.costPerPack,
          received_at: at,
          purchase_id: purchaseId,
        });
      newBatches.set(key, batchId);
    }
    const lineTotal = mulDiv(line.qty, line.costPerPack, product.units_per_pack);
    subtotal += lineTotal;
    batch.insert('purchase_items', {
      purchase_id: purchaseId,
      product_id: product.id,
      batch_id: batchId,
      qty: line.qty,
      free_qty: line.freeQty,
      purchase_price_per_pack: line.costPerPack,
      line_total: lineTotal,
    });
    batch.insert('stock_movements', {
      batch_id: batchId,
      product_id: product.id,
      qty: line.qty + line.freeQty,
      type: 'purchase',
      ref_type: 'purchase',
      ref_id: purchaseId,
      moved_at: at,
    });
    if (input.updatePrices) {
      batch.update('products', product.id, {
        mrp_per_pack: line.mrpPerPack,
        purchase_price_per_pack: line.costPerPack,
      });
    }
  }

  const discount = Math.min(Math.max(0, input.discount), subtotal);
  const total = subtotal - discount;
  const paid = Math.min(Math.max(0, input.paid), total);
  const due = total - paid;
  batch.update('purchases', purchaseId, { subtotal, discount, total, paid, due });
  if (due > 0) {
    batch.insert('supplier_ledger', {
      company_id: input.companyId,
      entry_type: 'purchase_due',
      amount: due,
      ref_type: 'purchase',
      ref_id: purchaseId,
      entry_at: at,
    });
  }
  await batch.commit();
  return purchaseId;
}

// ───────── reading ─────────

export interface PurchaseListRow extends PurchaseRow {
  company_name: string;
  sr_name: string | null;
  item_count: number;
}

const PURCHASE_SQL = `
  SELECT p.*, c.name AS company_name, s.name AS sr_name,
    (SELECT COUNT(*) FROM purchase_items i WHERE i.purchase_id = p.id AND i.deleted = 0) AS item_count
  FROM purchases p
  JOIN companies c ON c.id = p.company_id
  LEFT JOIN srs s ON s.id = p.sr_id
  WHERE p.deleted = 0`;

export async function listPurchases(
  db: Db,
  opts: {
    companyId?: string;
    /** Medicine companies or variety companies only. */
    group?: CompanyGroup;
    search?: string;
    /** Dhaka calendar dates, inclusive. */
    from?: Ymd;
    to?: Ymd;
    limit?: number;
  } = {},
): Promise<PurchaseListRow[]> {
  let sql = PURCHASE_SQL;
  const params: SqlValue[] = [];
  if (opts.companyId) {
    sql += ' AND p.company_id = ?';
    params.push(opts.companyId);
  }
  if (opts.group)
    sql += opts.group === 'medicine' ? " AND c.kind = 'pharma'" : " AND c.kind <> 'pharma'";
  if (opts.from) {
    sql += ' AND p.purchased_at >= ?';
    params.push(`${opts.from}T00:00:00.000+06:00`);
  }
  if (opts.to) {
    sql += ' AND p.purchased_at <= ?';
    params.push(`${opts.to}T23:59:59.999+06:00`);
  }
  if (opts.search?.trim()) {
    const like = likePattern(opts.search);
    await ensureSearchKeys(db);
    sql += ` AND (c.search_text LIKE ? ESCAPE '\\' OR p.supplier_invoice_no LIKE ? ESCAPE '\\'
      OR ${soundsLike('c.id')})`;
    params.push(like, like, soundLike(opts.search));
  }
  sql += ' ORDER BY p.purchased_at DESC, p.id DESC LIMIT ?';
  params.push(opts.limit ?? 1000);
  return db.query<PurchaseListRow>(sql, params);
}

export interface PurchaseItemDetail extends PurchaseItemRow {
  product_name: string;
  strength: string | null;
  kind: 'medicine' | 'variety';
  units_per_pack: number;
  base_unit: string;
  pack_unit: string | null;
  batch_no: string | null;
  expiry_date: Ymd | null;
  /** What is in this batch right now. */
  batch_qty: number;
  /** Net units of this batch sold to customers. */
  sold_qty: number;
  /** Base units of this line already sent back to the company. */
  returned_qty: number;
}

export async function getPurchase(
  db: Db,
  id: string,
): Promise<{ purchase: PurchaseListRow; items: PurchaseItemDetail[] } | null> {
  const purchase = (await db.query<PurchaseListRow>(`${PURCHASE_SQL} AND p.id = ?`, [id]))[0];
  if (!purchase) return null;
  const items = await db.query<PurchaseItemDetail>(
    `SELECT i.*, p.name AS product_name, p.strength, p.kind, b.units_per_pack, p.base_unit,
            p.pack_unit, b.batch_no, b.expiry_date,
            COALESCE((SELECT SUM(m.qty) FROM stock_movements m
               WHERE m.batch_id = i.batch_id AND m.deleted = 0), 0) AS batch_qty,
            COALESCE((SELECT -SUM(m.qty) FROM stock_movements m
               WHERE m.batch_id = i.batch_id AND m.deleted = 0
                 AND m.type IN ('sale', 'sale_void', 'customer_return')), 0) AS sold_qty,
            COALESCE((SELECT -SUM(m.qty) FROM stock_movements m
               WHERE m.deleted = 0 AND m.type = 'supplier_return'
                 AND m.ref_type = 'purchase_item' AND m.ref_id = i.id), 0) AS returned_qty
     FROM purchase_items i
     JOIN products p ON p.id = i.product_id
     JOIN batches b ON b.id = i.batch_id
     WHERE i.purchase_id = ? AND i.deleted = 0
     ORDER BY i.id`,
    [id],
  );
  return { purchase, items };
}

/**
 * Voids a purchase: the goods leave stock and the due is cancelled.
 * Not allowed once any of these goods has been sold — then use "return to company".
 */
export function voidPurchase(ctx: RepoCtx, purchaseId: string): Promise<void> {
  return serial(() => voidPurchaseNow(ctx, purchaseId));
}

async function voidPurchaseNow(ctx: RepoCtx, purchaseId: string): Promise<void> {
  const detail = await getPurchase(ctx.db, purchaseId);
  if (!detail) throw new RepoError('notFound');
  const { purchase, items } = detail;
  if (purchase.status !== 'completed') throw new RepoError('alreadyVoid');
  if (items.some((i) => i.returned_qty > 0)) throw new RepoError('hasReturns');
  const needed = new Map<string, number>();
  for (const item of items) {
    needed.set(item.batch_id, (needed.get(item.batch_id) ?? 0) + item.qty + item.free_qty);
  }
  for (const item of items) {
    if (item.sold_qty > 0 || item.batch_qty < (needed.get(item.batch_id) ?? 0)) {
      throw new RepoError('purchaseUsed');
    }
  }
  const at = toDhakaIso(ctx.now());
  const batch = new SyncBatch(ctx);
  batch.update('purchases', purchase.id, { status: 'void' });
  for (const item of items) {
    batch.insert('stock_movements', {
      // Fixed ids: the same void done on two computers counts once after sync.
      id: derivedId(item.id, 'void'),
      batch_id: item.batch_id,
      product_id: item.product_id,
      qty: -(item.qty + item.free_qty),
      type: 'supplier_return',
      ref_type: 'purchase_void',
      ref_id: purchase.id,
      moved_at: at,
    });
  }
  if (purchase.due > 0) {
    batch.insert('supplier_ledger', {
      id: derivedId(purchase.id, 'void'),
      company_id: purchase.company_id,
      entry_type: 'purchase_void',
      amount: -purchase.due,
      ref_type: 'purchase',
      ref_id: purchase.id,
      entry_at: at,
    });
  }
  if (purchase.paid > 0) {
    // The company hands back what was paid. Two rows that cancel out in the payable, so only
    // the cash book moves: the money comes back today and the purchase stays on its own day.
    batch.insert('supplier_ledger', {
      id: derivedId(purchase.id, 'void-credit'),
      company_id: purchase.company_id,
      entry_type: 'return_credit',
      amount: -purchase.paid,
      ref_type: 'purchase',
      ref_id: purchase.id,
      entry_at: at,
    });
    batch.insert('supplier_ledger', {
      id: derivedId(purchase.id, 'void-cash'),
      company_id: purchase.company_id,
      entry_type: 'payment',
      amount: purchase.paid,
      method: 'cash',
      ref_type: 'purchase',
      ref_id: purchase.id,
      entry_at: at,
      note: 'refund',
    });
  }
  await batch.commit();
}

/** Why goods went back to the company. */
export const RETURN_REASONS = ['expired', 'damaged', 'short_cash', 'other'] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];

/** The reason is kept at the start of the movement's note: "expired" or "expired: extra words". */
function reasonNote(reason: ReturnReason | undefined, note?: string | null): string | null {
  return [reason, note?.trim()].filter(Boolean).join(': ') || null;
}

export function parseReturnNote(note: string | null): {
  reason: ReturnReason | null;
  note: string | null;
} {
  const [head, ...rest] = (note ?? '').split(': ');
  if ((RETURN_REASONS as readonly string[]).includes(head ?? '')) {
    return { reason: head as ReturnReason, note: rest.join(': ') || null };
  }
  return { reason: null, note: note || null };
}

/** Money value of sending back `qty` units of one purchase line (its share of the discount). */
export function purchaseReturnValue(
  purchase: Pick<PurchaseRow, 'subtotal' | 'total'>,
  item: Pick<PurchaseItemRow, 'line_total' | 'qty'>,
  qty: number,
): number {
  if (item.qty <= 0) return 0;
  const share = mulDiv(item.line_total, qty, item.qty);
  return purchase.subtotal > 0 ? mulDiv(share, purchase.total, purchase.subtotal) : 0;
}

/**
 * How the money for goods sent back is settled:
 * - auto: taken off what the shop owes the company first; the rest comes back in cash;
 * - payable: all of it is taken off the payable (can leave the company owing the shop);
 * - cash: the company gives all of it back in cash.
 */
export type PurchaseRefundMode = 'auto' | 'payable' | 'cash';

export function splitPurchaseRefund(
  value: number,
  mode: PurchaseRefundMode,
  owed: number,
): { payable: number; cash: number } {
  const payable =
    mode === 'cash' ? 0 : mode === 'payable' ? value : Math.min(value, Math.max(owed, 0));
  return { payable, cash: value - payable };
}

/**
 * Sends some items of one purchase back to the company (for example when there was not enough
 * cash to keep everything). Stock goes down and the invoice is adjusted: the value comes off
 * the payable, or comes back as cash. Returns the value sent back.
 */
export function returnPurchaseItems(
  ctx: RepoCtx,
  purchaseId: string,
  lines: { purchaseItemId: string; qty: number }[],
  refund: PurchaseRefundMode,
  reason?: ReturnReason,
): Promise<number> {
  return serial(() => returnPurchaseItemsNow(ctx, purchaseId, lines, refund, reason));
}

async function returnPurchaseItemsNow(
  ctx: RepoCtx,
  purchaseId: string,
  lines: { purchaseItemId: string; qty: number }[],
  refund: PurchaseRefundMode,
  reason?: ReturnReason,
): Promise<number> {
  const detail = await getPurchase(ctx.db, purchaseId);
  if (!detail) throw new RepoError('notFound');
  const { purchase, items } = detail;
  if (purchase.status !== 'completed') throw new RepoError('alreadyVoid');
  const wanted = lines.filter((l) => l.qty !== 0);
  if (wanted.length === 0) throw new RepoError('badQty');
  const at = toDhakaIso(ctx.now());

  const batch = new SyncBatch(ctx);
  const taken = new Map<string, number>();
  let value = 0;
  for (const line of wanted) {
    const item = items.find((i) => i.id === line.purchaseItemId);
    if (!item) throw new RepoError('notFound');
    if (!Number.isInteger(line.qty) || line.qty < 0 || line.qty > item.qty - item.returned_qty) {
      throw new RepoError('returnTooMuch');
    }
    // Only what is still on the shelf can go back.
    const used = (taken.get(item.batch_id) ?? 0) + line.qty;
    if (used > item.batch_qty) throw new RepoError('insufficientStock');
    taken.set(item.batch_id, used);
    value += purchaseReturnValue(purchase, item, line.qty);
    batch.insert('stock_movements', {
      batch_id: item.batch_id,
      product_id: item.product_id,
      qty: -line.qty,
      type: 'supplier_return',
      ref_type: 'purchase_item',
      ref_id: item.id,
      moved_at: at,
      note: reasonNote(reason),
    });
  }
  if (value > 0) {
    const company = await getCompany(ctx.db, purchase.company_id);
    const split = splitPurchaseRefund(value, refund, company?.balance ?? 0);
    batch.insert('supplier_ledger', {
      company_id: purchase.company_id,
      entry_type: 'return_credit',
      amount: -value,
      ref_type: 'purchase',
      ref_id: purchase.id,
      entry_at: at,
    });
    if (split.cash > 0) {
      // Cash handed back by the company: the opposite of a payment, so the cash book counts it.
      batch.insert('supplier_ledger', {
        company_id: purchase.company_id,
        entry_type: 'payment',
        amount: split.cash,
        method: 'cash',
        ref_type: 'purchase',
        ref_id: purchase.id,
        entry_at: at,
        note: 'refund',
      });
    }
  }
  await batch.commit();
  return value;
}

// ───────── company payable ─────────

export interface SupplierStatementRow extends SupplierLedgerRow {
  supplier_invoice_no: string | null;
  balance: number;
}

/** Every ledger line of a company, oldest first, with the running balance. */
export async function getSupplierStatement(
  db: Db,
  companyId: string,
): Promise<SupplierStatementRow[]> {
  const rows = await db.query<Omit<SupplierStatementRow, 'balance'>>(
    `SELECT l.*, p.supplier_invoice_no
     FROM supplier_ledger l
     LEFT JOIN purchases p ON l.ref_type = 'purchase' AND p.id = l.ref_id
     WHERE l.company_id = ? AND l.deleted = 0
     ORDER BY l.entry_at, l.id`,
    [companyId],
  );
  let balance = 0;
  return rows.map((r) => {
    balance += r.amount;
    return { ...r, balance };
  });
}

/** "টাকা পরিশোধ": the shop pays a company. */
export async function payCompany(
  ctx: RepoCtx,
  input: { companyId: string; amount: number; method: PaymentMethod; note?: string | null },
): Promise<void> {
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new RepoError('badAmount');
  const batch = new SyncBatch(ctx);
  batch.insert('supplier_ledger', {
    company_id: input.companyId,
    entry_type: 'payment',
    amount: -input.amount,
    method: input.method,
    entry_at: toDhakaIso(ctx.now()),
    note: input.note?.trim() || null,
  });
  await batch.commit();
}

/**
 * "টাকা ফেরত পেলাম": the company gives back money it owes the shop (after a return that was
 * worth more than the shop still owed). The opposite of a payment.
 */
export async function receiveFromCompany(
  ctx: RepoCtx,
  input: { companyId: string; amount: number; method: PaymentMethod; note?: string | null },
): Promise<void> {
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new RepoError('badAmount');
  const batch = new SyncBatch(ctx);
  batch.insert('supplier_ledger', {
    company_id: input.companyId,
    entry_type: 'payment',
    amount: input.amount,
    method: input.method,
    entry_at: toDhakaIso(ctx.now()),
    note: input.note?.trim() || null,
  });
  await batch.commit();
}

/** What the shop already owed a company before it started using the app. */
export async function addOpeningPayable(
  ctx: RepoCtx,
  companyId: string,
  amount: number,
): Promise<void> {
  if (!Number.isInteger(amount) || amount <= 0) throw new RepoError('badAmount');
  const batch = new SyncBatch(ctx);
  batch.insert('supplier_ledger', {
    company_id: companyId,
    entry_type: 'opening',
    amount,
    entry_at: toDhakaIso(ctx.now()),
  });
  await batch.commit();
}

/**
 * "কোম্পানিতে ফেরত": expired or damaged goods go back to the company.
 * Stock goes down and the company owes the shop their purchase value. Returns that value.
 */
export async function returnToCompany(
  ctx: RepoCtx,
  input: { batchId: string; qty: number; note?: string | null; reason?: ReturnReason },
): Promise<number> {
  const rows = await ctx.db.query<{
    product_id: string;
    qty: number;
    units_per_pack: number;
    purchase_price_per_pack: number;
    company_id: string | null;
  }>(
    `SELECT s.product_id, s.qty, s.units_per_pack, s.purchase_price_per_pack,
            COALESCE(pu.company_id, p.company_id) AS company_id
     FROM v_batch_stock s
     JOIN batches b ON b.id = s.batch_id
     JOIN products p ON p.id = s.product_id
     LEFT JOIN purchases pu ON pu.id = b.purchase_id
     WHERE s.batch_id = ?`,
    [input.batchId],
  );
  const b = rows[0];
  if (!b) throw new RepoError('notFound');
  if (!b.company_id) throw new RepoError('noCompany');
  if (!Number.isInteger(input.qty) || input.qty <= 0) throw new RepoError('badQty');
  if (input.qty > b.qty) throw new RepoError('insufficientStock');
  const value = mulDiv(input.qty, b.purchase_price_per_pack, b.units_per_pack);
  const at = toDhakaIso(ctx.now());

  const batch = new SyncBatch(ctx);
  batch.insert('stock_movements', {
    batch_id: input.batchId,
    product_id: b.product_id,
    qty: -input.qty,
    type: 'supplier_return',
    ref_type: 'company',
    ref_id: b.company_id,
    moved_at: at,
    note: reasonNote(input.reason, input.note),
  });
  if (value > 0) {
    batch.insert('supplier_ledger', {
      company_id: b.company_id,
      entry_type: 'return_credit',
      amount: -value,
      ref_type: 'batch',
      ref_id: input.batchId,
      entry_at: at,
      note: input.note?.trim() || null,
    });
  }
  await batch.commit();
  return value;
}

// ───────── SR order list ─────────

export interface OrderRow {
  product_id: string;
  kind: 'medicine' | 'variety';
  name: string;
  strength: string | null;
  units_per_pack: number;
  base_unit: string;
  pack_unit: string | null;
  reorder_level: number;
  stock_qty: number;
  /** Base units, whole packs. */
  suggested_qty: number;
}

/** Products of a company that are out of stock or at/below their reorder level. */
export async function getOrderList(db: Db, companyId: string): Promise<OrderRow[]> {
  const rows = await db.query<Omit<OrderRow, 'suggested_qty'>>(
    `SELECT p.id AS product_id, p.kind, p.name, p.strength, p.units_per_pack, p.base_unit,
            p.pack_unit, p.reorder_level, COALESCE(s.qty, 0) AS stock_qty
     FROM products p LEFT JOIN v_product_stock s ON s.product_id = p.id
     WHERE p.deleted = 0 AND p.is_active = 1 AND p.company_id = ?
       AND (COALESCE(s.qty, 0) <= 0 OR (p.reorder_level > 0 AND COALESCE(s.qty, 0) <= p.reorder_level))
     ORDER BY p.name COLLATE NOCASE`,
    [companyId],
  );
  return rows.map((r) => ({
    ...r,
    suggested_qty: suggestOrderQty(r.stock_qty, r.reorder_level, r.units_per_pack),
  }));
}

// ───────── buying summary ─────────

export interface PurchaseSummary {
  /** Purchases made in the period (voided ones are left out). */
  count: number;
  /** What was bought, before returns. */
  total: number;
  /** Value of goods from these purchases that were sent back. */
  returned: number;
  /** total − returned: what the buying really cost. */
  net: number;
  /** Paid at the time of purchase. */
  paid: number;
  /** Left unpaid at the time of purchase. */
  due: number;
}

/** Total buying cost for a period (and optionally only medicine or variety companies). */
export async function purchaseSummary(
  db: Db,
  opts: { from?: Ymd; to?: Ymd; group?: CompanyGroup } = {},
): Promise<PurchaseSummary> {
  let where = "p.deleted = 0 AND p.status = 'completed'";
  const params: SqlValue[] = [];
  if (opts.from) {
    where += ' AND p.purchased_at >= ?';
    params.push(`${opts.from}T00:00:00.000+06:00`);
  }
  if (opts.to) {
    where += ' AND p.purchased_at <= ?';
    params.push(`${opts.to}T23:59:59.999+06:00`);
  }
  if (opts.group)
    where += opts.group === 'medicine' ? " AND c.kind = 'pharma'" : " AND c.kind <> 'pharma'";
  const from = 'FROM purchases p JOIN companies c ON c.id = p.company_id';

  const sums = await db.query<{
    count: number;
    total: number | null;
    paid: number | null;
    due: number | null;
  }>(
    `SELECT COUNT(*) AS count, SUM(p.total) AS total, SUM(p.paid) AS paid, SUM(p.due) AS due ${from} WHERE ${where}`,
    params,
  );
  // Returns are valued in TypeScript so the rounding matches the purchase page exactly.
  const returns = await db.query<{
    qty: number;
    item_qty: number;
    line_total: number;
    subtotal: number;
    total: number;
  }>(
    `SELECT -m.qty AS qty, i.qty AS item_qty, i.line_total, p.subtotal, p.total
     FROM stock_movements m
     JOIN purchase_items i ON i.id = m.ref_id
     JOIN purchases p ON p.id = i.purchase_id
     JOIN companies c ON c.id = p.company_id
     WHERE m.deleted = 0 AND m.type = 'supplier_return' AND m.ref_type = 'purchase_item' AND ${where}`,
    params,
  );
  const returned = returns.reduce(
    (sum, r) => sum + purchaseReturnValue(r, { line_total: r.line_total, qty: r.item_qty }, r.qty),
    0,
  );
  const total = sums[0]?.total ?? 0;
  return {
    count: sums[0]?.count ?? 0,
    total,
    returned,
    net: total - returned,
    paid: sums[0]?.paid ?? 0,
    due: sums[0]?.due ?? 0,
  };
}

// ───────── list of goods returned to companies ─────────

export interface CompanyReturnRow {
  id: string;
  moved_at: string;
  /** Base units sent back. */
  qty: number;
  /** Purchase value of what went back (paisa). */
  value: number;
  reason: ReturnReason | null;
  note: string | null;
  product_id: string;
  kind: 'medicine' | 'variety';
  name: string;
  strength: string | null;
  units_per_pack: number;
  base_unit: string;
  pack_unit: string | null;
  batch_no: string | null;
  expiry_date: Ymd | null;
  company_id: string | null;
  company_name: string | null;
  /** Set when the return was made from a purchase memo. */
  purchase_id: string | null;
  supplier_invoice_no: string | null;
}

/**
 * Everything sent back to companies, newest first: returns made from a purchase memo and
 * returns made from a product's batch (expired or damaged stock). Voided purchases are not
 * returns and are left out.
 */
export async function listCompanyReturns(
  db: Db,
  opts: {
    from?: Ymd;
    to?: Ymd;
    kind?: 'medicine' | 'variety';
    search?: string;
    limit?: number;
  } = {},
): Promise<CompanyReturnRow[]> {
  let sql = `
    SELECT m.id, m.moved_at, -m.qty AS qty, m.note AS raw_note,
           p.id AS product_id, p.kind, p.name, p.strength, p.units_per_pack, p.base_unit, p.pack_unit,
           b.batch_no, b.expiry_date, b.purchase_price_per_pack AS cost, b.units_per_pack AS b_units,
           i.qty AS item_qty, i.line_total, pu.id AS purchase_id, pu.subtotal, pu.total,
           pu.supplier_invoice_no, c.id AS company_id, c.name AS company_name
    FROM stock_movements m
    JOIN products p ON p.id = m.product_id
    LEFT JOIN batches b ON b.id = m.batch_id
    LEFT JOIN purchase_items i ON m.ref_type = 'purchase_item' AND i.id = m.ref_id
    LEFT JOIN purchases pu ON pu.id = i.purchase_id
    LEFT JOIN companies c
      ON c.id = COALESCE(pu.company_id, CASE WHEN m.ref_type = 'company' THEN m.ref_id END)
    WHERE m.deleted = 0 AND m.type = 'supplier_return' AND m.ref_type IN ('company', 'purchase_item')`;
  const params: SqlValue[] = [];
  if (opts.from) {
    sql += ' AND m.moved_at >= ?';
    params.push(`${opts.from}T00:00:00.000+06:00`);
  }
  if (opts.to) {
    sql += ' AND m.moved_at <= ?';
    params.push(`${opts.to}T23:59:59.999+06:00`);
  }
  if (opts.kind) {
    sql += ' AND p.kind = ?';
    params.push(opts.kind);
  }
  if (opts.search?.trim()) {
    const like = likePattern(opts.search);
    await ensureSearchKeys(db);
    sql += ` AND (p.search_text LIKE ? ESCAPE '\\' OR c.search_text LIKE ? ESCAPE '\\'
      OR ${soundsLike('p.id')} OR ${soundsLike('c.id')})`;
    params.push(like, like, soundLike(opts.search), soundLike(opts.search));
  }
  sql += ' ORDER BY m.moved_at DESC, m.id DESC LIMIT ?';
  params.push(opts.limit ?? 5000);

  type Raw = Omit<CompanyReturnRow, 'value' | 'reason' | 'note'> & {
    raw_note: string | null;
    cost: number | null;
    b_units: number | null;
    item_qty: number | null;
    line_total: number | null;
    subtotal: number | null;
    total: number | null;
  };
  const rows = await db.query<Raw>(sql, params);
  return rows.map(({ raw_note, cost, b_units, item_qty, line_total, subtotal, total, ...row }) => ({
    ...row,
    ...parseReturnNote(raw_note),
    // From a memo: that line's price with its share of the discount. From a batch: its cost.
    value:
      item_qty !== null && line_total !== null
        ? purchaseReturnValue(
            { subtotal: subtotal ?? 0, total: total ?? 0 },
            { line_total, qty: item_qty },
            row.qty,
          )
        : mulDiv(row.qty, cost ?? 0, Math.max(1, b_units ?? 1)),
  }));
}
