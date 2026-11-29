/** Customer dues: payments, adjustments, promises and the statement. The ledger is append-only. */
import type { Db } from '@/db/client';
import type { CustomerLedgerRow, DuePromiseRow, PaymentMethod } from '@/db/schema';
import { toDhakaIso, type Ymd } from '@/domain/dates';
import { type RepoCtx, serial, SyncBatch } from './base';
import { getCustomer } from './customersRepo';
import { RepoError } from './errors';

export interface StatementRow extends CustomerLedgerRow {
  invoice_no: string | null;
  /** Balance after this row. */
  balance: number;
}

/** Every ledger line of a customer, oldest first, with the running balance. */
export async function getStatement(db: Db, customerId: string): Promise<StatementRow[]> {
  const rows = await db.query<Omit<StatementRow, 'balance'>>(
    `SELECT l.*, s.invoice_no
     FROM customer_ledger l
     LEFT JOIN sales s ON l.ref_type = 'sale' AND s.id = l.ref_id
     WHERE l.customer_id = ? AND l.deleted = 0
     ORDER BY l.entry_at, l.id`,
    [customerId],
  );
  let balance = 0;
  return rows.map((r) => {
    balance += r.amount;
    return { ...r, balance };
  });
}

/**
 * A customer's promises, newest date first. A pending promise whose day has passed is shown
 * as "missed". That is worked out here and never written: a computer that was switched off
 * must not overwrite a promise another computer has already marked as kept.
 */
export async function listPromises(
  db: Db,
  customerId: string,
  today?: Ymd,
): Promise<DuePromiseRow[]> {
  const rows = await db.query<DuePromiseRow>(
    `SELECT * FROM due_promises WHERE customer_id = ? AND deleted = 0
     ORDER BY promised_date DESC, id DESC LIMIT 20`,
    [customerId],
  );
  if (!today) return rows;
  return rows.map((r) =>
    r.status === 'pending' && r.promised_date < today ? { ...r, status: 'missed' } : r,
  );
}

/**
 * "বাকি জমা নিন": the customer pays some or all of the due.
 * Pending promises are marked kept when the payment covers the promised amount (also when it
 * is paid before the promised day) or clears the balance.
 */
export function receivePayment(
  ctx: RepoCtx,
  input: { customerId: string; amount: number; method: PaymentMethod; note?: string | null },
  /** No longer needed; kept so callers do not have to change. */
  _today?: Ymd,
): Promise<number> {
  return serial(() => receivePaymentNow(ctx, input));
}

async function receivePaymentNow(
  ctx: RepoCtx,
  input: { customerId: string; amount: number; method: PaymentMethod; note?: string | null },
): Promise<number> {
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new RepoError('badAmount');
  const customer = await getCustomer(ctx.db, input.customerId);
  if (!customer) throw new RepoError('notFound');
  const newBalance = customer.balance - input.amount;

  const batch = new SyncBatch(ctx);
  batch.insert('customer_ledger', {
    customer_id: customer.id,
    entry_type: 'payment',
    amount: -input.amount,
    method: input.method,
    entry_at: toDhakaIso(ctx.now()),
    note: input.note?.trim() || null,
  });
  const pending = await ctx.db.query<DuePromiseRow>(
    "SELECT * FROM due_promises WHERE customer_id = ? AND status = 'pending' AND deleted = 0",
    [customer.id],
  );
  for (const promise of pending) {
    const covered = promise.amount !== null && input.amount >= promise.amount;
    if (newBalance <= 0 || covered) {
      batch.update('due_promises', promise.id, { status: 'kept' });
    }
  }
  await batch.commit();
  return newBalance;
}

/** A correction to the balance (plus = owes more, minus = owes less). Always a new row. */
export async function addAdjustment(
  ctx: RepoCtx,
  input: { customerId: string; amount: number; note: string },
): Promise<void> {
  if (!Number.isInteger(input.amount) || input.amount === 0) throw new RepoError('badAmount');
  if (!input.note.trim()) throw new RepoError('required');
  const batch = new SyncBatch(ctx);
  batch.insert('customer_ledger', {
    customer_id: input.customerId,
    entry_type: 'adjustment',
    amount: input.amount,
    entry_at: toDhakaIso(ctx.now()),
    note: input.note.trim(),
  });
  await batch.commit();
}

/** "কবে দিবে": replaces any earlier pending promise of this customer. */
export async function setPromise(
  ctx: RepoCtx,
  input: { customerId: string; date: Ymd; amount: number | null; note?: string | null },
): Promise<void> {
  const pending = await ctx.db.query<{ id: string }>(
    "SELECT id FROM due_promises WHERE customer_id = ? AND status = 'pending' AND deleted = 0",
    [input.customerId],
  );
  const batch = new SyncBatch(ctx);
  for (const p of pending) batch.update('due_promises', p.id, { status: 'cancelled' });
  batch.insert('due_promises', {
    customer_id: input.customerId,
    promised_date: input.date,
    amount: input.amount,
    status: 'pending',
    note: input.note?.trim() || null,
  });
  await batch.commit();
}
