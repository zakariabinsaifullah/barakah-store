/**
 * Flexiload (mobile recharge). PLAN §18.
 *
 * A recharge account is the shop's retailer balance with one operator. A recharge takes load
 * out of it and brings cash into the SHOP drawer; buying load from the distributor's SR does
 * the opposite. Every entry is one append-only row; a mistake is cancelled by a reversal row.
 */
import type { Db, SqlValue } from '../client';
import { toDhakaIso, type Ymd } from '@/domain/dates';
import { derivedId } from '@/domain/ids';
import { mulDiv } from '@/domain/money';
import { normalisePhone } from '@/domain/phone';
import { likePattern } from '@/domain/search';
import { isValidDialTemplate } from '@/domain/smsParse';
import { type RepoCtx, serial, SyncBatch } from './base';
import { dayEnd, dayStart } from './cashRepo';
import { RepoError } from './errors';
import { ensureSearchKeys, soundLike, soundsLike } from './searchRepo';

/** Mobile operators in Bangladesh. Keys are lowercase letters only. */
export const RECHARGE_OPERATORS = [
  'gp',
  'robi',
  'airtel',
  'banglalink',
  'teletalk',
  'other',
] as const;
export type RechargeOperator = (typeof RECHARGE_OPERATORS)[number];
export type RechargeTxnType = 'recharge' | 'buy' | 'adjustment';

/** Commission rates are "paisa per ৳1,000", so the divisor is ৳1,000 in paisa. */
const PER_THOUSAND = 100_000;

const PREFIX: Record<string, RechargeOperator> = {
  '017': 'gp',
  '013': 'gp',
  '018': 'robi',
  '016': 'airtel',
  '019': 'banglalink',
  '014': 'banglalink',
  '015': 'teletalk',
};

/**
 * The operator a number most likely belongs to, from its first three digits. Only a guess:
 * a number can be moved to another operator, so the shopkeeper can always pick another.
 */
export function operatorOfNumber(phone: string): RechargeOperator | null {
  const number = normalisePhone(phone);
  return number ? (PREFIX[number.slice(0, 3)] ?? null) : null;
}

// ───────── accounts ─────────

export interface RechargeAccountInput {
  operator: RechargeOperator;
  number: string;
  label: string | null;
  /** Paisa earned per ৳1,000 of load. */
  rate: number;
  low_alert: number | null;
  note: string | null;
  /** The recharge code to dial, e.g. `*123*{number}*{amount}*{pin}#`; empty = none. */
  dial_template?: string | null;
}

export interface RechargeAccountRow extends RechargeAccountInput {
  id: string;
  is_active: number;
  /** Load left in the account (paisa), from the transactions. */
  balance: number;
}

function cleanAccount(input: RechargeAccountInput): Record<string, SqlValue> {
  // The number can be added later; when it is given it has to be a real mobile number.
  const typed = input.number.trim();
  const number = typed ? normalisePhone(typed) : '';
  if (number === null) throw new RepoError('badPhone');
  if (!(RECHARGE_OPERATORS as readonly string[]).includes(input.operator))
    throw new RepoError('required');
  if (!Number.isInteger(input.rate) || input.rate < 0) throw new RepoError('badAmount');
  if (input.low_alert !== null && (!Number.isInteger(input.low_alert) || input.low_alert < 0)) {
    throw new RepoError('badAmount');
  }
  return {
    operator: input.operator,
    number,
    label: input.label?.trim() || null,
    rate: input.rate,
    low_alert: input.low_alert,
    note: input.note?.trim() || null,
    ...(input.dial_template !== undefined
      ? { dial_template: dialTemplate(input.dial_template) }
      : {}),
  };
}

function dialTemplate(template: string | null): string | null {
  const t = template?.trim();
  if (!t) return null;
  if (!isValidDialTemplate(t)) throw new RepoError('badDialTemplate');
  return t;
}

async function sameAccount(
  db: Db,
  data: Record<string, SqlValue>,
  exceptId = '',
): Promise<boolean> {
  const rows = await db.query<{ id: string }>(
    'SELECT id FROM recharge_accounts WHERE deleted = 0 AND operator = ? AND number = ? AND id <> ?',
    [data.operator ?? null, data.number ?? null, exceptId],
  );
  return rows.length > 0;
}

export async function createRechargeAccount(
  ctx: RepoCtx,
  input: RechargeAccountInput,
): Promise<string> {
  const data = cleanAccount(input);
  if (await sameAccount(ctx.db, data)) throw new RepoError('duplicate');
  const batch = new SyncBatch(ctx);
  const id = batch.insert('recharge_accounts', data);
  await batch.commit();
  return id;
}

export async function updateRechargeAccount(
  ctx: RepoCtx,
  id: string,
  input: RechargeAccountInput & { is_active?: boolean },
): Promise<void> {
  const data = cleanAccount(input);
  if (await sameAccount(ctx.db, data, id)) throw new RepoError('duplicate');
  if (input.is_active !== undefined) data.is_active = input.is_active ? 1 : 0;
  const batch = new SyncBatch(ctx);
  batch.update('recharge_accounts', id, data);
  await batch.commit();
}

const ACCOUNT_SQL = `
  SELECT a.id, a.operator, a.number, a.label, a.rate, a.low_alert, a.note, a.is_active,
         a.dial_template,
         COALESCE(b.balance, 0) AS balance
  FROM recharge_accounts a LEFT JOIN v_recharge_balance b ON b.account_id = a.id
  WHERE a.deleted = 0`;

export function listRechargeAccounts(
  db: Db,
  opts: { includeInactive?: boolean } = {},
): Promise<RechargeAccountRow[]> {
  return db.query<RechargeAccountRow>(
    `${ACCOUNT_SQL} ${opts.includeInactive ? '' : 'AND a.is_active = 1'}
     ORDER BY a.is_active DESC,
       CASE a.operator WHEN 'gp' THEN 0 WHEN 'robi' THEN 1 WHEN 'airtel' THEN 2
                       WHEN 'banglalink' THEN 3 WHEN 'teletalk' THEN 4 ELSE 5 END, a.id`,
  );
}

export async function getRechargeAccount(db: Db, id: string): Promise<RechargeAccountRow | null> {
  return (await db.query<RechargeAccountRow>(`${ACCOUNT_SQL} AND a.id = ?`, [id]))[0] ?? null;
}

/** Estimated commission on a recharge (paisa). */
export function rechargeCommission(
  account: Pick<RechargeAccountRow, 'rate'>,
  amount: number,
): number {
  return account.rate > 0 ? mulDiv(amount, account.rate, PER_THOUSAND) : 0;
}

/** Load received for a given cost at the account's rate: cost + commission. */
export function loadForCost(account: Pick<RechargeAccountRow, 'rate'>, cost: number): number {
  return cost + rechargeCommission(account, cost);
}

// ───────── a recharge for a customer ─────────

export interface RechargeInput {
  accountId: string;
  /** The number being recharged. */
  phone: string;
  amount: number;
  /** Part the customer will pay later; needs a customer from the list. */
  due?: number;
  customerId?: string | null;
  note?: string | null;
  /** Save even though the account would go below zero (the app's balance may be behind). */
  allowLowBalance?: boolean;
}

export async function recordRecharge(ctx: RepoCtx, input: RechargeInput): Promise<string> {
  const { amount } = input;
  const due = input.due ?? 0;
  if (!Number.isInteger(amount) || amount <= 0) throw new RepoError('badAmount');
  // Operators only take whole taka: ৳10.50 would be saved as typed but dialled as ৳11.
  if (amount % 100 !== 0) throw new RepoError('rechargeWholeTaka');
  if (!Number.isInteger(due) || due < 0 || due > amount) throw new RepoError('badAmount');
  const phone = normalisePhone(input.phone);
  if (!phone) throw new RepoError('badPhone');
  const account = await getRechargeAccount(ctx.db, input.accountId);
  if (!account || !account.is_active) throw new RepoError('notFound');
  if (due > 0 && !input.customerId) throw new RepoError('mfsDueNeedsCustomer');
  if (input.customerId) {
    const rows = await ctx.db.query<{ id: string }>(
      'SELECT id FROM customers WHERE id = ? AND deleted = 0',
      [input.customerId],
    );
    if (!rows[0]) throw new RepoError('notFound');
  }
  if (account.balance - amount < 0 && !input.allowLowBalance)
    throw new RepoError('rechargeLowBalance');

  const at = toDhakaIso(ctx.now());
  const note = input.note?.trim() || null;
  const batch = new SyncBatch(ctx);
  const id = batch.insert('recharge_transactions', {
    account_id: account.id,
    txn_type: 'recharge',
    amount,
    balance_delta: -amount,
    cash_delta: amount - due,
    commission_est: rechargeCommission(account, amount),
    due_amount: due,
    customer_id: input.customerId ?? null,
    customer_phone: phone,
    txn_at: at,
    note,
  });
  if (due > 0 && input.customerId) {
    // An unpaid recharge joins the customer's ordinary due (বাকি).
    batch.insert('customer_ledger', {
      customer_id: input.customerId,
      entry_type: 'adjustment',
      amount: due,
      ref_type: 'recharge_txn',
      ref_id: id,
      entry_at: at,
      note,
    });
  }
  await batch.commit();
  return id;
}

// ───────── buying load from the distributor ─────────

async function rechargeCompany(db: Db, id: string): Promise<{ id: string; operator: string }> {
  const rows = await db.query<{ id: string; recharge_operator: string | null }>(
    'SELECT id, recharge_operator FROM companies WHERE id = ? AND deleted = 0',
    [id],
  );
  if (!rows[0]?.recharge_operator) throw new RepoError('notFound');
  return { id: rows[0].id, operator: rows[0].recharge_operator };
}

/**
 * Load bought from the distributor's SR. `load` is what lands in the account, `cost` is what it
 * costs the shop (the difference is the commission), `paid` is the cash handed over now from the
 * shop drawer. The rest goes on the distributor's ordinary payable account, so "টাকা পরিশোধ"
 * on its page settles it like any other company.
 */
export async function buyLoad(
  ctx: RepoCtx,
  input: {
    accountId: string;
    companyId: string;
    srId?: string | null;
    load: number;
    cost: number;
    paid: number;
    note?: string | null;
  },
): Promise<string> {
  const { load, cost, paid } = input;
  if (!Number.isInteger(load) || load <= 0) throw new RepoError('badAmount');
  if (!Number.isInteger(cost) || cost <= 0 || cost > load) throw new RepoError('badAmount');
  if (!Number.isInteger(paid) || paid < 0 || paid > cost) throw new RepoError('badAmount');
  const account = await getRechargeAccount(ctx.db, input.accountId);
  if (!account || !account.is_active) throw new RepoError('notFound');
  const company = await rechargeCompany(ctx.db, input.companyId);
  if (company.operator !== account.operator) throw new RepoError('rechargeWrongCompany');

  const owed = cost - paid;
  const at = toDhakaIso(ctx.now());
  const note = input.note?.trim() || null;
  const batch = new SyncBatch(ctx);
  const id = batch.insert('recharge_transactions', {
    account_id: account.id,
    txn_type: 'buy',
    amount: load,
    balance_delta: load,
    cash_delta: -paid,
    cost,
    due_amount: owed,
    company_id: company.id,
    sr_id: input.srId || null,
    txn_at: at,
    note,
  });
  if (owed > 0) {
    batch.insert('supplier_ledger', {
      company_id: company.id,
      entry_type: 'purchase_due',
      amount: owed,
      ref_type: 'recharge_txn',
      ref_id: id,
      entry_at: at,
      note,
    });
  }
  await batch.commit();
  return id;
}

// ───────── counted balance ─────────

/**
 * "ব্যালেন্স মিলান": the owner types what the operator's retailer menu shows; the difference is
 * saved as a correction. The first time, this is how the starting balance is entered.
 */
export async function setRechargeBalance(
  ctx: RepoCtx,
  input: { accountId: string; actual: number; note?: string | null },
): Promise<number> {
  if (!Number.isInteger(input.actual) || input.actual < 0) throw new RepoError('badAmount');
  const account = await getRechargeAccount(ctx.db, input.accountId);
  if (!account) throw new RepoError('notFound');
  const diff = input.actual - account.balance;
  if (diff === 0) return 0;
  const batch = new SyncBatch(ctx);
  batch.insert('recharge_transactions', {
    account_id: account.id,
    txn_type: 'adjustment',
    amount: Math.abs(diff),
    balance_delta: diff,
    txn_at: toDhakaIso(ctx.now()),
    note: input.note?.trim() || null,
  });
  await batch.commit();
  return diff;
}

// ───────── cancel ─────────

/** Cancels an entry with a reversal row; the customer's due or the distributor's account follows. */
export function voidRechargeTxn(ctx: RepoCtx, id: string): Promise<void> {
  return serial(() => voidRechargeTxnNow(ctx, id));
}

async function voidRechargeTxnNow(ctx: RepoCtx, id: string): Promise<void> {
  const rows = await ctx.db.query<{
    id: string;
    account_id: string;
    txn_type: RechargeTxnType;
    amount: number;
    balance_delta: number;
    cash_delta: number;
    cost: number;
    commission_est: number;
    due_amount: number;
    customer_id: string | null;
    customer_phone: string | null;
    company_id: string | null;
    sr_id: string | null;
    void_of: string | null;
    voided: number;
  }>(
    `SELECT t.*, EXISTS (SELECT 1 FROM recharge_transactions r WHERE r.void_of = t.id AND r.deleted = 0) AS voided
     FROM recharge_transactions t WHERE t.id = ? AND t.deleted = 0`,
    [id],
  );
  const txn = rows[0];
  if (!txn) throw new RepoError('notFound');
  if (txn.void_of || txn.voided) throw new RepoError('alreadyVoid');

  const at = toDhakaIso(ctx.now());
  const batch = new SyncBatch(ctx);
  // Fixed ids: the same cancel done on two computers is ONE reversal after sync.
  batch.insert('recharge_transactions', {
    id: derivedId(txn.id, 'void'),
    account_id: txn.account_id,
    txn_type: txn.txn_type,
    amount: txn.amount,
    balance_delta: -txn.balance_delta,
    cash_delta: -txn.cash_delta,
    cost: -txn.cost,
    commission_est: -txn.commission_est,
    due_amount: -txn.due_amount,
    customer_id: txn.customer_id,
    customer_phone: txn.customer_phone,
    company_id: txn.company_id,
    sr_id: txn.sr_id,
    void_of: txn.id,
    txn_at: at,
  });
  if (txn.due_amount > 0 && txn.txn_type === 'recharge' && txn.customer_id) {
    batch.insert('customer_ledger', {
      id: derivedId(txn.id, 'void-customer'),
      customer_id: txn.customer_id,
      entry_type: 'adjustment',
      amount: -txn.due_amount,
      ref_type: 'recharge_txn',
      ref_id: txn.id,
      entry_at: at,
    });
  }
  if (txn.due_amount > 0 && txn.txn_type === 'buy' && txn.company_id) {
    batch.insert('supplier_ledger', {
      id: derivedId(txn.id, 'void-supplier'),
      company_id: txn.company_id,
      entry_type: 'adjustment',
      amount: -txn.due_amount,
      ref_type: 'recharge_txn',
      ref_id: txn.id,
      entry_at: at,
    });
  }
  await batch.commit();
}

// ───────── lists and totals ─────────

export interface RechargeTxnRow {
  id: string;
  txn_at: string;
  txn_type: RechargeTxnType;
  amount: number;
  balance_delta: number;
  cash_delta: number;
  cost: number;
  commission_est: number;
  due_amount: number;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  company_id: string | null;
  company_name: string | null;
  sr_name: string | null;
  note: string | null;
  account_id: string;
  operator: RechargeOperator;
  /** 1 when a reversal row exists for it. */
  voided: number;
}

export interface RechargeListOpts {
  from?: Ymd;
  to?: Ymd;
  accountId?: string;
  operator?: RechargeOperator;
  type?: RechargeTxnType;
  customerId?: string;
  /** Exactly this number (its history). */
  phone?: string;
  search?: string;
  limit?: number;
}

/** Entries, newest first. Reversal rows themselves are not listed; the original is marked. */
export async function listRechargeTxns(
  db: Db,
  opts: RechargeListOpts = {},
): Promise<RechargeTxnRow[]> {
  let sql = `
    SELECT t.id, t.txn_at, t.txn_type, t.amount, t.balance_delta, t.cash_delta, t.cost,
           t.commission_est, t.due_amount, t.customer_id, c.name AS customer_name, t.customer_phone,
           t.company_id, co.name AS company_name, sr.name AS sr_name, t.note, t.account_id, a.operator,
           EXISTS (SELECT 1 FROM recharge_transactions r WHERE r.void_of = t.id AND r.deleted = 0) AS voided
    FROM recharge_transactions t
    JOIN recharge_accounts a ON a.id = t.account_id
    LEFT JOIN customers c ON c.id = t.customer_id
    LEFT JOIN companies co ON co.id = t.company_id
    LEFT JOIN srs sr ON sr.id = t.sr_id
    WHERE t.deleted = 0 AND t.void_of IS NULL`;
  const params: SqlValue[] = [];
  const and = (clause: string, ...values: SqlValue[]) => {
    sql += ` AND ${clause}`;
    params.push(...values);
  };
  if (opts.from) and('t.txn_at >= ?', dayStart(opts.from));
  if (opts.to) and('t.txn_at <= ?', dayEnd(opts.to));
  if (opts.accountId) and('t.account_id = ?', opts.accountId);
  if (opts.operator) and('a.operator = ?', opts.operator);
  if (opts.type) and('t.txn_type = ?', opts.type);
  if (opts.customerId) and('t.customer_id = ?', opts.customerId);
  if (opts.phone) and('t.customer_phone = ?', normalisePhone(opts.phone) ?? opts.phone);
  if (opts.search?.trim()) {
    const like = likePattern(opts.search);
    await ensureSearchKeys(db);
    and(
      `(t.customer_phone LIKE ? ESCAPE '\\' OR c.search_text LIKE ? ESCAPE '\\'
        OR co.search_text LIKE ? ESCAPE '\\' OR ${soundsLike('c.id')})`,
      like,
      like,
      like,
      soundLike(opts.search),
    );
  }
  sql += ' ORDER BY t.txn_at DESC, t.id DESC LIMIT ?';
  params.push(opts.limit ?? 5000);
  return db.query<RechargeTxnRow>(sql, params);
}

export interface RechargeSummary {
  /** Recharges done for customers. */
  count: number;
  recharged: number;
  /** Estimated commission on those recharges. */
  commissionEst: number;
  /** Given on credit to customers. */
  due: number;
  /** Load bought, what it cost, and the commission that came with it. */
  loadBought: number;
  loadCost: number;
}

/** Totals for a period. A cancelled entry and its reversal add up to nothing. */
export async function rechargeSummary(
  db: Db,
  opts: { from?: Ymd; to?: Ymd; operator?: RechargeOperator } = {},
): Promise<RechargeSummary> {
  let where = 't.deleted = 0';
  const params: SqlValue[] = [];
  if (opts.from) {
    where += ' AND t.txn_at >= ?';
    params.push(dayStart(opts.from));
  }
  if (opts.to) {
    where += ' AND t.txn_at <= ?';
    params.push(dayEnd(opts.to));
  }
  if (opts.operator) {
    where += ' AND a.operator = ?';
    params.push(opts.operator);
  }
  const rows = await db.query<{
    txn_type: RechargeTxnType;
    n: number;
    amount: number;
    commission: number;
    due: number;
    cost: number;
  }>(
    `SELECT t.txn_type, SUM(CASE WHEN t.void_of IS NULL THEN 1 ELSE -1 END) AS n,
            SUM(CASE WHEN t.void_of IS NULL THEN t.amount ELSE -t.amount END) AS amount,
            SUM(t.commission_est) AS commission, SUM(t.due_amount) AS due, SUM(t.cost) AS cost
     FROM recharge_transactions t JOIN recharge_accounts a ON a.id = t.account_id
     WHERE ${where} GROUP BY t.txn_type`,
    params,
  );
  const sale = rows.find((r) => r.txn_type === 'recharge');
  const buy = rows.find((r) => r.txn_type === 'buy');
  return {
    count: sale?.n ?? 0,
    recharged: sale?.amount ?? 0,
    commissionEst: sale?.commission ?? 0,
    due: sale?.due ?? 0,
    loadBought: buy?.amount ?? 0,
    loadCost: buy?.cost ?? 0,
  };
}

export interface RechargeReportRow {
  label: string;
  count: number;
  recharged: number;
  earned: number;
  loadBought: number;
  loadCost: number;
}

/** Recharge by day, by month or by operator. Cancelled entries net out. */
export function rechargeReport(
  db: Db,
  range: { from: Ymd; to: Ymd },
  by: 'day' | 'month' | 'operator',
): Promise<RechargeReportRow[]> {
  const label =
    by === 'day'
      ? 'substr(t.txn_at, 1, 10)'
      : by === 'month'
        ? 'substr(t.txn_at, 1, 7)'
        : 'a.operator';
  const sign = 'CASE WHEN t.void_of IS NULL THEN 1 ELSE -1 END';
  const of = (type: string, what: string) =>
    `COALESCE(SUM(CASE WHEN t.txn_type = '${type}' THEN ${what} END), 0)`;
  return db.query<RechargeReportRow>(
    `SELECT ${label} AS label, ${of('recharge', sign)} AS count,
            ${of('recharge', `t.amount * ${sign}`)} AS recharged,
            ${of('recharge', 't.commission_est')} AS earned,
            ${of('buy', `t.amount * ${sign}`)} AS loadBought, ${of('buy', 't.cost')} AS loadCost
     FROM recharge_transactions t JOIN recharge_accounts a ON a.id = t.account_id
     WHERE t.deleted = 0 AND t.txn_at BETWEEN ? AND ? AND t.txn_type IN ('recharge', 'buy')
     GROUP BY label ORDER BY label ${by === 'operator' ? '' : 'DESC'}`,
    [dayStart(range.from), dayEnd(range.to)],
  );
}

/** The recharge register: every recharge of the period, oldest first, cancelled left out. */
export async function rechargeRegister(
  db: Db,
  range: { from: Ymd; to: Ymd },
): Promise<RechargeTxnRow[]> {
  const rows = await listRechargeTxns(db, {
    from: range.from,
    to: range.to,
    type: 'recharge',
    limit: 20_000,
  });
  return rows.filter((r) => !r.voided).reverse();
}
