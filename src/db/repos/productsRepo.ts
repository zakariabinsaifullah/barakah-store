/** Products (medicine + variety), batches and stock movements. Stock always comes from the views. */
import type { Db, SqlValue } from '@/db/client';
import type { BatchStockRow, MovementType, ProductKind, ProductRow } from '@/db/schema';
import { addDays, isValidYmd, toDhakaIso, type Ymd } from '@/domain/dates';
import { productIdFromCode } from '@/domain/productCode';
import { buildSearchText, likePattern, normaliseSearch } from '@/domain/search';
import { type RepoCtx, SyncBatch } from './base';
import { RepoError } from './errors';
import { consonantsLike, ensureSearchKeys, soundLike, soundsLike } from './searchRepo';

export interface ProductInput {
  kind: ProductKind;
  name: string;
  name_bn: string | null;
  company_id: string | null;
  generic_name: string | null;
  strength: string | null;
  dosage_form: string | null;
  /** Medicine only: what it is used for. */
  indication?: string | null;
  category: string | null;
  base_unit: string;
  pack_unit: string | null;
  units_per_pack: number;
  mrp_per_pack: number;
  purchase_price_per_pack: number | null;
  /** Paisa for one base unit sold loose. Empty = the pack price divided by its units. */
  loose_price?: number | null;
  reorder_level: number;
  track_expiry: boolean;
  allow_loose_sale: boolean;
  rx_required: boolean;
  rack: string | null;
  barcode: string | null;
  note: string | null;
}

export interface ProductListRow extends ProductRow {
  company_name: string | null;
  /** Base units in stock (can be negative after overselling). */
  stock_qty: number;
  nearest_expiry: Ymd | null;
}

export type ProductFilter = 'all' | 'low' | 'out' | 'expiring' | 'expired' | 'inactive';

/** Days ahead that count as "expiring soon" in the list filter. */
export const EXPIRING_DAYS = 30;

const SELECT_SQL = `
  SELECT p.*, c.name AS company_name,
         COALESCE(s.qty, 0) AS stock_qty, s.nearest_expiry
  FROM products p
  LEFT JOIN companies c ON c.id = p.company_id
  LEFT JOIN v_product_stock s ON s.product_id = p.id
  WHERE p.deleted = 0`;

export async function listProducts(
  db: Db,
  opts: {
    kind: ProductKind;
    today: Ymd;
    search?: string;
    companyId?: string;
    /** Variety goods only: exact category. */
    category?: string;
    filter?: ProductFilter;
    limit?: number;
  },
): Promise<ProductListRow[]> {
  const filter = opts.filter ?? 'all';
  let sql = `${SELECT_SQL} AND p.kind = ? AND p.is_active = ?`;
  const params: SqlValue[] = [opts.kind, filter === 'inactive' ? 0 : 1];
  if (opts.companyId) {
    sql += ' AND p.company_id = ?';
    params.push(opts.companyId);
  }
  if (opts.category) {
    sql += ' AND p.category = ?';
    params.push(opts.category);
  }
  if (filter === 'low')
    sql += ' AND p.reorder_level > 0 AND s.qty > 0 AND s.qty <= p.reorder_level';
  if (filter === 'out') sql += ' AND COALESCE(s.qty, 0) <= 0';
  if (filter === 'expired') {
    sql += ' AND s.nearest_expiry < ?';
    params.push(opts.today);
  }
  if (filter === 'expiring') {
    sql += ' AND s.nearest_expiry >= ? AND s.nearest_expiry <= ?';
    params.push(opts.today, addDays(opts.today, EXPIRING_DAYS));
  }
  const term = opts.search ? normaliseSearch(opts.search) : '';
  if (term) {
    // Exact text first; the sound matches let Bangla typing find English names and the reverse.
    await ensureSearchKeys(db);
    const match = productMatch(term);
    sql += ` AND ${match.sql}`;
    params.push(...match.params);
    sql += ` ORDER BY ${match.rank}, p.name COLLATE NOCASE`;
    params.push(...match.rankParams);
  } else {
    sql += ' ORDER BY p.name COLLATE NOCASE';
  }
  sql += ' LIMIT ?';
  params.push(opts.limit ?? 5000);
  return db.query<ProductListRow>(sql, params);
}

/**
 * Which products a typed (or spoken) term finds, in either script, and how well. Ranks:
 * 0 name starts with it, 1 a word starts with it, 2 other text or sounds-like match,
 * 3 only the consonants match, word for word (an English name said in Bangla, "হুইল" →
 * "Wheel"), 4 the consonants only start the words.
 */
function productMatch(term: string) {
  const like = likePattern(term);
  const close = `(p.search_text LIKE ? ESCAPE '\\' OR c.search_text LIKE ? ESCAPE '\\'
    OR ${soundsLike('p.id')} OR ${soundsLike('c.id')})`;
  const closeParams: SqlValue[] = [like, like, soundLike(term), soundLike(term)];
  const loose = consonantsLike('p.id', term);
  const word = consonantsLike('p.id', term, true);
  return {
    sql: `(${close} OR ${loose.sql})`,
    params: [...closeParams, ...loose.params],
    rank: `CASE
        WHEN p.search_text LIKE ? ESCAPE '\\' THEN 0
        WHEN p.search_text LIKE ? ESCAPE '\\' THEN 1
        WHEN ${close} THEN 2
        WHEN ${word.sql} THEN 3
        ELSE 4 END`,
    rankParams: [
      like.slice(1),
      `% ${like.slice(1)}`,
      ...closeParams,
      ...word.params,
    ] as SqlValue[],
  };
}

/** How many products the dropdown on the sale and purchase screens lists without typing. */
export const BROWSE_LIMIT = 300;

/**
 * The product dropdown before anything is typed: active products by name. On the purchase
 * screen the chosen company's own products come first.
 */
export function browseProducts(
  db: Db,
  opts: { companyId?: string; limit?: number } = {},
): Promise<ProductListRow[]> {
  return db.query<ProductListRow>(
    `${SELECT_SQL} AND p.is_active = 1
     ORDER BY COALESCE(p.company_id = ?, 0) DESC, p.name COLLATE NOCASE LIMIT ?`,
    [opts.companyId ?? null, opts.limit ?? BROWSE_LIMIT],
  );
}

/** Sale-screen search across medicine and variety: active products, best matches first. */
export async function searchProducts(
  db: Db,
  search: string,
  limit = 12,
): Promise<ProductListRow[]> {
  const term = normaliseSearch(search);
  if (!term) return [];
  await ensureSearchKeys(db);
  const match = productMatch(term);
  return db.query<ProductListRow>(
    `${SELECT_SQL} AND p.is_active = 1 AND ${match.sql}
     ORDER BY ${match.rank}, COALESCE(s.qty, 0) <= 0, p.name COLLATE NOCASE
     LIMIT ?`,
    [...match.params, ...match.rankParams, limit],
  );
}

/** Stock of one batch, added up from its movements (the same sum as v_batch_stock). */
const BATCH_QTY = `COALESCE((SELECT SUM(m.qty) FROM stock_movements m
  WHERE m.batch_id = b.id AND m.deleted = 0), 0)`;

/**
 * One product with its stock. Computed exactly like the stock views, but for this product
 * only: asking the view for one product makes SQLite add up every movement in the shop, which
 * made each sale and purchase slower as the history grew.
 */
export async function getProduct(db: Db, id: string): Promise<ProductListRow | null> {
  const rows = await db.query<ProductListRow>(
    `SELECT p.*, c.name AS company_name,
            COALESCE((SELECT SUM(${BATCH_QTY}) FROM batches b
               WHERE b.product_id = p.id AND b.deleted = 0), 0) AS stock_qty,
            (SELECT MIN(b.expiry_date) FROM batches b
               WHERE b.product_id = p.id AND b.deleted = 0 AND ${BATCH_QTY} > 0) AS nearest_expiry
     FROM products p LEFT JOIN companies c ON c.id = p.company_id
     WHERE p.deleted = 0 AND p.id = ?`,
    [id],
  );
  return rows[0] ?? null;
}

/**
 * The one active product with exactly this barcode, or null when there is none or more than
 * one (then the ordinary search list is shown and a person chooses).
 */
export async function findByBarcode(db: Db, code: string): Promise<ProductListRow | null> {
  const text = code.trim();
  if (!text) return null;
  // The shop's own QR label holds the product id.
  const id = productIdFromCode(text);
  if (id) {
    const ids = await db.query<ProductListRow>(
      `${SELECT_SQL} AND p.is_active = 1 AND p.id = ? LIMIT 1`,
      [id],
    );
    return ids[0] ?? null;
  }
  const rows = await db.query<ProductListRow>(
    `${SELECT_SQL} AND p.is_active = 1 AND p.barcode = ? LIMIT 2`,
    [text],
  );
  return rows.length === 1 ? (rows[0] as ProductListRow) : null;
}

/** Several products at once, in no particular order. */
export async function getProductsByIds(db: Db, ids: readonly string[]): Promise<ProductListRow[]> {
  if (ids.length === 0) return [];
  return db.query<ProductListRow>(`${SELECT_SQL} AND p.id IN (${ids.map(() => '?').join(', ')})`, [
    ...ids,
  ]);
}

/** Same name + strength + form + company already exists? Returns that product. */
export async function findDuplicateProduct(
  db: Db,
  input: Pick<ProductInput, 'kind' | 'name' | 'strength' | 'dosage_form' | 'company_id'>,
  exceptId?: string,
): Promise<ProductRow | null> {
  const rows = await db.query<ProductRow>(
    `SELECT * FROM products
     WHERE deleted = 0 AND kind = ? AND name = ? COLLATE NOCASE
       AND COALESCE(strength, '') = ? COLLATE NOCASE
       AND COALESCE(dosage_form, '') = ?
       AND COALESCE(company_id, '') = ?
       AND id <> ?
     LIMIT 1`,
    [
      input.kind,
      input.name.trim(),
      input.strength?.trim() ?? '',
      input.dosage_form ?? '',
      input.company_id ?? '',
      exceptId ?? '',
    ],
  );
  return rows[0] ?? null;
}

function productColumns(input: ProductInput) {
  const name = input.name.trim();
  if (!name) throw new RepoError('required');
  if (!Number.isInteger(input.units_per_pack) || input.units_per_pack < 1) {
    throw new RepoError('badNumber');
  }
  if (!Number.isInteger(input.mrp_per_pack) || input.mrp_per_pack < 0) {
    throw new RepoError('badAmount');
  }
  const medicine = input.kind === 'medicine';
  const text = (v: string | null) => v?.trim() || null;
  const hasPack = input.units_per_pack > 1 && !!text(input.pack_unit);
  const loose = input.loose_price ?? null;
  if (loose !== null && (!Number.isSafeInteger(loose) || loose < 0)) {
    throw new RepoError('badAmount');
  }
  return {
    kind: input.kind,
    name,
    name_bn: text(input.name_bn),
    company_id: input.company_id || null,
    generic_name: medicine ? text(input.generic_name) : null,
    strength: medicine ? text(input.strength) : null,
    dosage_form: medicine ? text(input.dosage_form) : null,
    indication: medicine ? text(input.indication ?? null) : null,
    category: medicine ? null : text(input.category),
    base_unit: input.base_unit,
    pack_unit: hasPack ? text(input.pack_unit) : null,
    units_per_pack: hasPack ? input.units_per_pack : 1,
    mrp_per_pack: input.mrp_per_pack,
    purchase_price_per_pack: input.purchase_price_per_pack,
    // Only means something when single pieces of a pack can be sold.
    loose_price: hasPack && input.allow_loose_sale && loose ? loose : null,
    reorder_level: Math.max(0, input.reorder_level),
    track_expiry: input.track_expiry ? 1 : 0,
    allow_loose_sale: input.allow_loose_sale ? 1 : 0,
    rx_required: medicine && input.rx_required ? 1 : 0,
    rack: text(input.rack),
    barcode: text(input.barcode),
    note: text(input.note),
    search_text: buildSearchText(
      name,
      input.name_bn,
      medicine ? input.generic_name : input.category,
      medicine ? input.strength : null,
      input.barcode,
      medicine ? input.indication : null,
    ),
  };
}

/** Statements for a new product, so several can share one batch (CSV import). No duplicate check. */
export function insertProductInto(batch: SyncBatch, input: ProductInput): string {
  return batch.insert('products', productColumns(input));
}

export async function createProduct(ctx: RepoCtx, input: ProductInput): Promise<string> {
  if (await findDuplicateProduct(ctx.db, input)) throw new RepoError('duplicateProduct');
  const batch = new SyncBatch(ctx);
  const id = batch.insert('products', productColumns(input));
  await batch.commit();
  return id;
}

export async function updateProduct(ctx: RepoCtx, id: string, input: ProductInput): Promise<void> {
  if (await findDuplicateProduct(ctx.db, input, id)) throw new RepoError('duplicateProduct');
  const batch = new SyncBatch(ctx);
  batch.update('products', id, productColumns(input));
  await batch.commit();
}

/** Products are deactivated, never deleted: sales and stock history point at them. */
export async function setProductActive(ctx: RepoCtx, id: string, active: boolean): Promise<void> {
  const batch = new SyncBatch(ctx);
  batch.update('products', id, { is_active: active ? 1 : 0 });
  await batch.commit();
}

export async function listCategories(db: Db): Promise<string[]> {
  const rows = await db.query<{ category: string }>(
    `SELECT DISTINCT category FROM products
     WHERE deleted = 0 AND category IS NOT NULL AND category <> '' ORDER BY category`,
  );
  return rows.map((r) => r.category);
}

/** Other brands with the same generic + strength + form that are in stock. */
export async function listAlternatives(db: Db, product: ProductRow): Promise<ProductListRow[]> {
  if (product.kind !== 'medicine' || !product.generic_name) return [];
  return db.query<ProductListRow>(
    `${SELECT_SQL} AND p.kind = 'medicine' AND p.is_active = 1 AND p.id <> ?
       AND p.generic_name = ? COLLATE NOCASE
       AND COALESCE(p.strength, '') = ? COLLATE NOCASE
       AND COALESCE(p.dosage_form, '') = ?
       AND COALESCE(s.qty, 0) > 0
     ORDER BY p.name COLLATE NOCASE`,
    [product.id, product.generic_name, product.strength ?? '', product.dosage_form ?? ''],
  );
}

// ───────── batches and stock ─────────

// The columns of v_batch_stock, computed for the batches asked for only (see getProduct).
const BATCH_SQL = `
  SELECT b.id AS batch_id, b.product_id, b.batch_no, b.expiry_date, b.units_per_pack,
         b.mrp_per_pack, b.purchase_price_per_pack, ${BATCH_QTY} AS qty, b.received_at
  FROM batches b WHERE b.deleted = 0`;

/** Batches of a product, earliest expiry first (FEFO order). */
export async function listBatches(db: Db, productId: string): Promise<BatchStockRow[]> {
  return db.query<BatchStockRow>(
    `${BATCH_SQL} AND b.product_id = ?
     ORDER BY b.expiry_date IS NULL, b.expiry_date, b.received_at`,
    [productId],
  );
}

async function getBatch(db: Db, batchId: string): Promise<BatchStockRow> {
  const rows = await db.query<BatchStockRow>(`${BATCH_SQL} AND b.id = ?`, [batchId]);
  if (!rows[0]) throw new RepoError('notFound');
  return rows[0];
}

export interface MovementListRow {
  id: string;
  batch_id: string;
  batch_no: string | null;
  qty: number;
  type: MovementType;
  moved_at: string;
  note: string | null;
}

export async function listMovements(
  db: Db,
  productId: string,
  limit = 200,
): Promise<MovementListRow[]> {
  return db.query<MovementListRow>(
    `SELECT m.id, m.batch_id, b.batch_no, m.qty, m.type, m.moved_at, m.note
     FROM stock_movements m LEFT JOIN batches b ON b.id = m.batch_id
     WHERE m.product_id = ? AND m.deleted = 0
     ORDER BY m.moved_at DESC, m.id DESC LIMIT ?`,
    [productId, limit],
  );
}

export interface OpeningStockInput {
  productId: string;
  batchNo: string | null;
  expiryDate: Ymd | null;
  /** Base units, more than zero. */
  qty: number;
  purchasePricePerPack: number;
  mrpPerPack: number;
}

/** Statements for opening stock, so several can share one batch (import, demo data). */
export async function openingStockInto(
  batch: SyncBatch,
  ctx: RepoCtx,
  input: OpeningStockInput,
  product?: Pick<ProductRow, 'id' | 'track_expiry' | 'units_per_pack'>,
): Promise<void> {
  const p = product ?? (await getProduct(ctx.db, input.productId));
  if (!p) throw new RepoError('notFound');
  if (!Number.isInteger(input.qty) || input.qty <= 0) throw new RepoError('badQty');
  if (input.expiryDate && !isValidYmd(input.expiryDate)) throw new RepoError('badExpiry');
  if (p.track_expiry && !input.expiryDate) throw new RepoError('expiryRequired');
  const batchNo = input.batchNo?.trim() || null;
  const expiry = p.track_expiry ? input.expiryDate : (input.expiryDate ?? null);
  const at = toDhakaIso(ctx.now());

  // The same batch number, expiry and prices mean the same physical batch: add to it.
  const existing = product
    ? []
    : await ctx.db.query<{ id: string }>(
        `SELECT id FROM batches WHERE deleted = 0 AND product_id = ?
           AND COALESCE(batch_no, '') = ? AND COALESCE(expiry_date, '') = ?
           AND mrp_per_pack = ? AND purchase_price_per_pack = ? AND units_per_pack = ?
         ORDER BY id LIMIT 1`,
        [
          p.id,
          batchNo ?? '',
          expiry ?? '',
          input.mrpPerPack,
          input.purchasePricePerPack,
          p.units_per_pack,
        ],
      );
  const batchId =
    existing[0]?.id ??
    batch.insert('batches', {
      product_id: p.id,
      batch_no: batchNo,
      expiry_date: expiry,
      units_per_pack: p.units_per_pack,
      mrp_per_pack: input.mrpPerPack,
      purchase_price_per_pack: input.purchasePricePerPack,
      received_at: at,
      purchase_id: null,
    });
  batch.insert('stock_movements', {
    batch_id: batchId,
    product_id: p.id,
    qty: input.qty,
    type: 'opening',
    moved_at: at,
  });
}

export async function addOpeningStock(ctx: RepoCtx, input: OpeningStockInput): Promise<void> {
  const batch = new SyncBatch(ctx);
  await openingStockInto(batch, ctx, input);
  await batch.commit();
}

export type AdjustReason = 'count' | 'damage' | 'lost';

/**
 * Stock adjustment: the owner says how many are really there.
 * The difference is written as a new movement; old rows are never changed.
 */
export async function adjustStock(
  ctx: RepoCtx,
  input: { batchId: string; actualQty: number; reason: AdjustReason; note?: string | null },
): Promise<number> {
  if (!Number.isInteger(input.actualQty) || input.actualQty < 0) throw new RepoError('badQty');
  const current = await getBatch(ctx.db, input.batchId);
  const delta = input.actualQty - current.qty;
  if (delta === 0) throw new RepoError('noChange');
  const batch = new SyncBatch(ctx);
  batch.insert('stock_movements', {
    batch_id: current.batch_id,
    product_id: current.product_id,
    qty: delta,
    type: input.reason === 'damage' ? 'damage' : 'adjustment',
    moved_at: toDhakaIso(ctx.now()),
    note: [input.reason, input.note?.trim()].filter(Boolean).join(': '),
  });
  await batch.commit();
  return delta;
}

/** Removes everything left in an expired batch from stock. Returns the quantity written off. */
export async function writeOffExpired(ctx: RepoCtx, batchId: string, today: Ymd): Promise<number> {
  const current = await getBatch(ctx.db, batchId);
  if (!current.expiry_date || current.expiry_date >= today) throw new RepoError('notExpired');
  if (current.qty <= 0) throw new RepoError('noStock');
  const batch = new SyncBatch(ctx);
  batch.insert('stock_movements', {
    batch_id: current.batch_id,
    product_id: current.product_id,
    qty: -current.qty,
    type: 'expired_writeoff',
    moved_at: toDhakaIso(ctx.now()),
  });
  await batch.commit();
  return current.qty;
}

// ───────── stock count ("স্টক মিলান") ─────────

export interface CountRow extends BatchStockRow {
  kind: ProductKind;
  name: string;
  strength: string | null;
  base_unit: string;
  pack_unit: string | null;
  rack: string | null;
  company_name: string | null;
}

/** Every batch of the chosen products, in shelf order, for counting by hand. */
export async function listCountSheet(
  db: Db,
  opts: { kind?: ProductKind; companyId?: string; rack?: string } = {},
): Promise<CountRow[]> {
  let sql = `
    SELECT s.*, b.received_at, p.kind, p.name, p.strength, p.base_unit, p.pack_unit, p.rack,
           c.name AS company_name
    FROM v_batch_stock s
    JOIN batches b ON b.id = s.batch_id
    JOIN products p ON p.id = s.product_id
    LEFT JOIN companies c ON c.id = p.company_id
    WHERE p.deleted = 0 AND p.is_active = 1`;
  const params: SqlValue[] = [];
  if (opts.kind) {
    sql += ' AND p.kind = ?';
    params.push(opts.kind);
  }
  if (opts.companyId) {
    sql += ' AND p.company_id = ?';
    params.push(opts.companyId);
  }
  if (opts.rack) {
    sql += ' AND p.rack = ?';
    params.push(opts.rack);
  }
  sql += ' ORDER BY p.rack IS NULL, p.rack, p.name COLLATE NOCASE, s.expiry_date';
  return db.query<CountRow>(sql, params);
}

export async function listRacks(db: Db): Promise<string[]> {
  const rows = await db.query<{ rack: string }>(
    `SELECT DISTINCT rack FROM products
     WHERE deleted = 0 AND is_active = 1 AND rack IS NOT NULL AND rack <> '' ORDER BY rack`,
  );
  return rows.map((r) => r.rack);
}

/**
 * Saves a stock count: one adjustment movement for every batch whose counted quantity differs
 * from the records, all in one transaction. Returns how many batches changed.
 */
export async function applyStockCount(
  ctx: RepoCtx,
  counts: { batchId: string; actualQty: number }[],
): Promise<number> {
  const at = toDhakaIso(ctx.now());
  const batch = new SyncBatch(ctx);
  let changed = 0;
  for (const count of counts) {
    if (!Number.isInteger(count.actualQty) || count.actualQty < 0) throw new RepoError('badQty');
    const current = await getBatch(ctx.db, count.batchId);
    const delta = count.actualQty - current.qty;
    if (delta === 0) continue;
    batch.insert('stock_movements', {
      batch_id: current.batch_id,
      product_id: current.product_id,
      qty: delta,
      type: 'adjustment',
      ref_type: 'stock_count',
      moved_at: at,
      note: 'count',
    });
    changed += 1;
  }
  await batch.commit();
  return changed;
}
