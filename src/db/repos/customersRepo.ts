/** Customers (কাস্টমার). Balances always come from v_customer_balance. */
import type { Db, SqlValue } from '@/db/client';
import type { CustomerRow } from '@/db/schema';
import { toDhakaIso } from '@/domain/dates';
import { normalisePhone } from '@/domain/phone';
import { buildSearchText, likePattern } from '@/domain/search';
import { type RepoCtx, SyncBatch } from './base';
import { RepoError } from './errors';
import { ensureSearchKeys, soundLike, soundsLike } from './searchRepo';

export interface CustomerInput {
  name: string;
  phone: string | null;
  village: string | null;
  address: string | null;
  father_or_ref: string | null;
  /** Paisa; null = no limit. */
  credit_limit: number | null;
  note: string | null;
  is_vip: boolean;
}

export interface CustomerListRow extends CustomerRow {
  /** Paisa. Positive = the customer owes the shop. */
  balance: number;
  last_payment_at: string | null;
}

export type CustomerView = 'all' | 'dues' | 'vip';
/** Extra filter on a list: customers who owe money, or who owe nothing. */
export type DueFilter = 'all' | 'has' | 'none';

const SELECT_SQL = `
  SELECT c.*, COALESCE(b.balance, 0) AS balance, b.last_payment_at
  FROM customers c LEFT JOIN v_customer_balance b ON b.customer_id = c.id
  WHERE c.deleted = 0`;

export async function listCustomers(
  db: Db,
  opts: { view?: CustomerView; search?: string; due?: DueFilter } = {},
): Promise<CustomerListRow[]> {
  const view = opts.view ?? 'all';
  let sql = `${SELECT_SQL} AND c.is_active = 1`;
  const params: SqlValue[] = [];
  if (view === 'vip') sql += ' AND c.is_vip = 1';
  if (view === 'dues' || opts.due === 'has') sql += ' AND COALESCE(b.balance, 0) > 0';
  if (view !== 'dues' && opts.due === 'none') sql += ' AND COALESCE(b.balance, 0) <= 0';
  if (opts.search?.trim()) {
    await ensureSearchKeys(db);
    sql += ` AND (c.search_text LIKE ? ESCAPE '\\' OR ${soundsLike('c.id')})`;
    params.push(likePattern(opts.search), soundLike(opts.search));
  }
  sql +=
    view === 'dues'
      ? ' ORDER BY balance DESC, c.name COLLATE NOCASE'
      : ' ORDER BY c.name COLLATE NOCASE';
  return db.query<CustomerListRow>(sql, params);
}

export async function getCustomer(db: Db, id: string): Promise<CustomerListRow | null> {
  const rows = await db.query<CustomerListRow>(`${SELECT_SQL} AND c.id = ?`, [id]);
  return rows[0] ?? null;
}

/** Other customers already using this phone number (a warning, not a block). */
export async function findCustomersByPhone(
  db: Db,
  phone: string,
  exceptId?: string,
): Promise<CustomerRow[]> {
  const p = normalisePhone(phone);
  if (!p) return [];
  return db.query<CustomerRow>(
    'SELECT * FROM customers WHERE deleted = 0 AND phone = ? AND id <> ?',
    [p, exceptId ?? ''],
  );
}

function customerColumns(input: CustomerInput) {
  const name = input.name.trim();
  if (!name) throw new RepoError('required');
  let phone: string | null = null;
  if (input.phone?.trim()) {
    phone = normalisePhone(input.phone);
    if (!phone) throw new RepoError('badPhone');
  }
  const text = (v: string | null) => v?.trim() || null;
  return {
    name,
    phone,
    village: text(input.village),
    address: text(input.address),
    father_or_ref: text(input.father_or_ref),
    credit_limit: input.credit_limit,
    note: text(input.note),
    is_vip: input.is_vip ? 1 : 0,
    search_text: buildSearchText(name, phone, input.village, input.father_or_ref),
  };
}

/** Statements for a new customer, so several can share one batch (import, demo data). */
export function createCustomerInto(
  batch: SyncBatch,
  ctx: RepoCtx,
  input: CustomerInput,
  openingDue = 0,
): string {
  if (!Number.isInteger(openingDue) || openingDue < 0) throw new RepoError('badAmount');
  const id = batch.insert('customers', customerColumns(input));
  if (openingDue > 0) {
    batch.insert('customer_ledger', {
      customer_id: id,
      entry_type: 'opening',
      amount: openingDue,
      entry_at: toDhakaIso(ctx.now()),
    });
  }
  return id;
}

/** New customer; an old due they already owe is recorded as an "opening" ledger row. */
export async function createCustomer(
  ctx: RepoCtx,
  input: CustomerInput,
  openingDue = 0,
): Promise<string> {
  const batch = new SyncBatch(ctx);
  const id = createCustomerInto(batch, ctx, input, openingDue);
  await batch.commit();
  return id;
}

export async function updateCustomer(
  ctx: RepoCtx,
  id: string,
  input: CustomerInput,
): Promise<void> {
  const batch = new SyncBatch(ctx);
  batch.update('customers', id, customerColumns(input));
  await batch.commit();
}

export async function setCustomerVip(ctx: RepoCtx, id: string, vip: boolean): Promise<void> {
  const batch = new SyncBatch(ctx);
  batch.update('customers', id, { is_vip: vip ? 1 : 0 });
  await batch.commit();
}

/** Customers are deactivated, never deleted: their ledger must stay. */
export async function setCustomerActive(ctx: RepoCtx, id: string, active: boolean): Promise<void> {
  const batch = new SyncBatch(ctx);
  batch.update('customers', id, { is_active: active ? 1 : 0 });
  await batch.commit();
}

export async function totalDue(db: Db): Promise<number> {
  const rows = await db.query<{ total: number | null }>(
    `SELECT SUM(b.balance) AS total FROM v_customer_balance b
     JOIN customers c ON c.id = b.customer_id
     WHERE c.is_active = 1 AND b.balance > 0`,
  );
  return rows[0]?.total ?? 0;
}
