/**
 * "মুছুন" for the master records. Nothing is ever erased from the database:
 *  - a record nothing points at gets `deleted = 1`;
 *  - a record that old sales, purchases or ledgers point at is only switched off
 *    (`is_active = 0`), so every old memo and report still shows it. It can be switched on again
 *    from its list ("বন্ধগুলোও দেখান").
 * A record that still holds stock, a due or a balance cannot be removed at all.
 */
import type { Db, SqlValue } from '../client';
import { type RepoCtx, SyncBatch } from './base';
import { RepoError } from './errors';

export type DeleteResult = 'deleted' | 'hidden';

async function any(db: Db, sqls: string[], id: string): Promise<boolean> {
  for (const sql of sqls) {
    if ((await db.query<{ x: number }>(`SELECT 1 AS x FROM ${sql} LIMIT 1`, [id])).length > 0)
      return true;
  }
  return false;
}

async function value(db: Db, sql: string, params: SqlValue[]): Promise<number> {
  return (await db.query<{ v: number | null }>(sql, params))[0]?.v ?? 0;
}

async function mustExist(db: Db, table: string, id: string): Promise<void> {
  const rows = await db.query<{ id: string }>(
    `SELECT id FROM ${table} WHERE id = ? AND deleted = 0`,
    [id],
  );
  if (!rows[0]) throw new RepoError('notFound');
}

/** A product with stock on the shelf cannot be removed: write it off or adjust it first. */
export async function deleteProduct(ctx: RepoCtx, id: string): Promise<DeleteResult> {
  await mustExist(ctx.db, 'products', id);
  const stock = await value(ctx.db, 'SELECT qty AS v FROM v_product_stock WHERE product_id = ?', [
    id,
  ]);
  if (stock !== 0) throw new RepoError('deleteHasStock');
  const used = await any(
    ctx.db,
    [
      'stock_movements WHERE product_id = ? AND deleted = 0',
      'sale_items WHERE product_id = ? AND deleted = 0',
      'purchase_items WHERE product_id = ? AND deleted = 0',
    ],
    id,
  );
  const batch = new SyncBatch(ctx);
  if (used) batch.update('products', id, { is_active: 0 });
  else batch.softDelete('products', id);
  await batch.commit();
  return used ? 'hidden' : 'deleted';
}

/** A customer who owes money (or is owed) cannot be removed until the account is settled. */
export async function deleteCustomer(ctx: RepoCtx, id: string): Promise<DeleteResult> {
  await mustExist(ctx.db, 'customers', id);
  const balance = await value(
    ctx.db,
    'SELECT balance AS v FROM v_customer_balance WHERE customer_id = ?',
    [id],
  );
  if (balance !== 0) throw new RepoError('deleteHasDue');
  const used = await any(
    ctx.db,
    [
      'sales WHERE customer_id = ? AND deleted = 0',
      'customer_ledger WHERE customer_id = ? AND deleted = 0',
      'mfs_transactions WHERE customer_id = ? AND deleted = 0',
      'recharge_transactions WHERE customer_id = ? AND deleted = 0',
    ],
    id,
  );
  const batch = new SyncBatch(ctx);
  if (used) batch.update('customers', id, { is_active: 0 });
  else batch.softDelete('customers', id);
  await batch.commit();
  return used ? 'hidden' : 'deleted';
}

/** A company with an unsettled account or with products still on sale cannot be removed. Its SRs go with it. */
export async function deleteCompany(ctx: RepoCtx, id: string): Promise<DeleteResult> {
  await mustExist(ctx.db, 'companies', id);
  const balance = await value(
    ctx.db,
    'SELECT balance AS v FROM v_supplier_balance WHERE company_id = ?',
    [id],
  );
  if (balance !== 0) throw new RepoError('deleteHasPayable');
  const products = await value(
    ctx.db,
    'SELECT COUNT(*) AS v FROM products WHERE company_id = ? AND deleted = 0 AND is_active = 1',
    [id],
  );
  if (products > 0) throw new RepoError('deleteHasProducts');
  const used = await any(
    ctx.db,
    [
      'products WHERE company_id = ? AND deleted = 0',
      'purchases WHERE company_id = ? AND deleted = 0',
      'supplier_ledger WHERE company_id = ? AND deleted = 0',
      'mfs_transactions WHERE company_id = ? AND deleted = 0',
      'recharge_transactions WHERE company_id = ? AND deleted = 0',
    ],
    id,
  );
  const srs = await ctx.db.query<{ id: string }>(
    'SELECT id FROM srs WHERE company_id = ? AND deleted = 0',
    [id],
  );
  const batch = new SyncBatch(ctx);
  for (const sr of srs) batch.softDelete('srs', sr.id);
  if (used) batch.update('companies', id, { is_active: 0 });
  else batch.softDelete('companies', id);
  await batch.commit();
  return used ? 'hidden' : 'deleted';
}

/** A wallet that still holds e-money cannot be removed: match its balance to zero first. */
export async function deleteMfsAccount(ctx: RepoCtx, id: string): Promise<DeleteResult> {
  await mustExist(ctx.db, 'mfs_accounts', id);
  const balance = await value(
    ctx.db,
    'SELECT balance AS v FROM v_mfs_wallet_balance WHERE account_id = ?',
    [id],
  );
  if (balance !== 0) throw new RepoError('deleteHasBalance');
  const used = await any(ctx.db, ['mfs_transactions WHERE account_id = ? AND deleted = 0'], id);
  const batch = new SyncBatch(ctx);
  if (used) batch.update('mfs_accounts', id, { is_active: 0 });
  else batch.softDelete('mfs_accounts', id);
  await batch.commit();
  return used ? 'hidden' : 'deleted';
}

/** A recharge account that still holds load cannot be removed: match its balance to zero first. */
export async function deleteRechargeAccount(ctx: RepoCtx, id: string): Promise<DeleteResult> {
  await mustExist(ctx.db, 'recharge_accounts', id);
  const balance = await value(
    ctx.db,
    'SELECT balance AS v FROM v_recharge_balance WHERE account_id = ?',
    [id],
  );
  if (balance !== 0) throw new RepoError('deleteHasBalance');
  const used = await any(
    ctx.db,
    ['recharge_transactions WHERE account_id = ? AND deleted = 0'],
    id,
  );
  const batch = new SyncBatch(ctx);
  if (used) batch.update('recharge_accounts', id, { is_active: 0 });
  else batch.softDelete('recharge_accounts', id);
  await batch.commit();
  return used ? 'hidden' : 'deleted';
}
