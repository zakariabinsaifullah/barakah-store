/**
 * Mobile banking service (bKash, Nagad, Rocket). PLAN §17.
 *
 * A wallet holds e-money; the mobile-banking cash drawer holds notes. Every transaction is one
 * append-only row saying how each of the two changed. Balances are sums, never stored.
 * A wrong entry is cancelled by a reversal row (`void_of`), never edited.
 */
import type { Db, SqlValue } from '../client';
import { toDhakaIso, type Ymd } from '@/domain/dates';
import { derivedId } from '@/domain/ids';
import { mulDiv } from '@/domain/money';
import { isValidMenuCode } from '@/domain/smsParse';
import { normalisePhone } from '@/domain/phone';
import { toEnglishDigits } from '@/domain/digits';
import { likePattern } from '@/domain/search';
import { type RepoCtx, serial, SyncBatch } from './base';
import { dayEnd, dayStart } from './cashRepo';
import { RepoError } from './errors';
import { ensureSearchKeys, soundLike, soundsLike } from './searchRepo';
import { getAllSettings, setSettings } from './settingsRepo';

/**
 * Mobile financial services in Bangladesh. Keys are lowercase letters only. The list lives
 * here, not in the database, so a new provider is one line (plus its two labels).
 */
export const MFS_PROVIDERS = [
  'bkash',
  'nagad',
  'rocket',
  'upay',
  'surecash',
  'mcash',
  'mycash',
  'okwallet',
  'tap',
  'telecash',
  'islamicwallet',
  'meghnapay',
  'cellfin',
  'other',
] as const;
export type MfsProvider = (typeof MFS_PROVIDERS)[number];
export type MfsAccountType = 'agent' | 'personal';
/** What the shop does for a customer. */
export const MFS_CUSTOMER_TYPES = ['cash_in', 'cash_out', 'send_money'] as const;
export type MfsCustomerType = (typeof MFS_CUSTOMER_TYPES)[number];
export type MfsTxnType =
  | MfsCustomerType
  | 'b2b_buy'
  | 'b2b_return'
  | 'agent_payment'
  | 'agent_receipt'
  | 'commission'
  | 'adjustment'
  | 'transfer';

/** Commission rates are "paisa per ৳1,000", so the divisor is ৳1,000 in paisa. */
const PER_THOUSAND = 100_000;

// ───────── wallets ─────────

export interface MfsAccountInput {
  provider: MfsProvider;
  account_type: MfsAccountType;
  number: string;
  label: string | null;
  cash_in_rate: number;
  cash_out_rate: number;
  low_alert: number | null;
  note: string | null;
  /** The menu code the phone dials (`*247#`); empty = the provider's usual code. */
  dial_template?: string | null;
}

export interface MfsAccountRow extends MfsAccountInput {
  id: string;
  is_active: number;
  /** E-money in the wallet (paisa), from the transactions. */
  balance: number;
}

function cleanAccount(input: MfsAccountInput): Record<string, SqlValue> {
  // The number can be added later; when it is given it has to be a real mobile number.
  const typed = input.number.trim();
  const number = typed ? normalisePhone(typed) : '';
  if (number === null) throw new RepoError('badPhone');
  if (!(MFS_PROVIDERS as readonly string[]).includes(input.provider))
    throw new RepoError('required');
  for (const rate of [input.cash_in_rate, input.cash_out_rate]) {
    if (!Number.isInteger(rate) || rate < 0) throw new RepoError('badAmount');
  }
  if (input.low_alert !== null && (!Number.isInteger(input.low_alert) || input.low_alert < 0)) {
    throw new RepoError('badAmount');
  }
  return {
    provider: input.provider,
    account_type: input.account_type,
    number,
    label: input.label?.trim() || null,
    cash_in_rate: input.cash_in_rate,
    cash_out_rate: input.cash_out_rate,
    low_alert: input.low_alert,
    note: input.note?.trim() || null,
    ...(input.dial_template !== undefined ? { dial_template: menuCode(input.dial_template) } : {}),
  };
}

function menuCode(code: string | null): string | null {
  const c = code?.trim();
  if (!c) return null;
  if (!isValidMenuCode(c)) throw new RepoError('badMenuCode');
  return c;
}

async function sameAccount(
  db: Db,
  data: Record<string, SqlValue>,
  exceptId = '',
): Promise<boolean> {
  const rows = await db.query<{ id: string }>(
    `SELECT id FROM mfs_accounts WHERE deleted = 0 AND provider = ? AND account_type = ?
       AND number = ? AND id <> ?`,
    [data.provider ?? null, data.account_type ?? null, data.number ?? null, exceptId],
  );
  return rows.length > 0;
}

export async function createMfsAccount(ctx: RepoCtx, input: MfsAccountInput): Promise<string> {
  const data = cleanAccount(input);
  if (await sameAccount(ctx.db, data)) throw new RepoError('duplicate');
  const batch = new SyncBatch(ctx);
  const id = batch.insert('mfs_accounts', data);
  await batch.commit();
  return id;
}

export async function updateMfsAccount(
  ctx: RepoCtx,
  id: string,
  input: MfsAccountInput & { is_active?: boolean },
): Promise<void> {
  const data = cleanAccount(input);
  if (await sameAccount(ctx.db, data, id)) throw new RepoError('duplicate');
  if (input.is_active !== undefined) data.is_active = input.is_active ? 1 : 0;
  const batch = new SyncBatch(ctx);
  batch.update('mfs_accounts', id, data);
  await batch.commit();
}

const ACCOUNT_SQL = `
  SELECT a.id, a.provider, a.account_type, a.number, a.label, a.cash_in_rate, a.cash_out_rate,
         a.low_alert, a.note, a.dial_template, a.is_active, COALESCE(b.balance, 0) AS balance
  FROM mfs_accounts a LEFT JOIN v_mfs_wallet_balance b ON b.account_id = a.id
  WHERE a.deleted = 0`;

export function listMfsAccounts(
  db: Db,
  opts: { includeInactive?: boolean } = {},
): Promise<MfsAccountRow[]> {
  return db.query<MfsAccountRow>(
    `${ACCOUNT_SQL} ${opts.includeInactive ? '' : 'AND a.is_active = 1'}
     ORDER BY a.is_active DESC,
       CASE a.provider WHEN 'bkash' THEN 0 WHEN 'nagad' THEN 1 WHEN 'rocket' THEN 2 ELSE 3 END,
       a.account_type`,
  );
}

export async function getMfsAccount(db: Db, id: string): Promise<MfsAccountRow | null> {
  return (await db.query<MfsAccountRow>(`${ACCOUNT_SQL} AND a.id = ?`, [id]))[0] ?? null;
}

// ───────── a transaction for a customer ─────────

export interface MfsTxnInput {
  accountId: string;
  type: MfsCustomerType;
  /** Face value (paisa). */
  amount: number;
  /** Extra the shop takes from the customer in cash (paisa). */
  charge?: number;
  /** What the provider takes from the wallet, for send money (paisa). */
  fee?: number;
  /** Part the customer will pay later; needs a customer from the list. */
  due?: number;
  customerId?: string | null;
  customerPhone?: string | null;
  trxId?: string | null;
  note?: string | null;
  /** Save even though the wallet would go below zero (the app's balance may be behind). */
  allowLowWallet?: boolean;
}

/** How one customer transaction changes the wallet and the cash drawer. Pure. */
export function mfsEffect(
  type: MfsCustomerType,
  amount: number,
  opts: { charge?: number; fee?: number; due?: number } = {},
): { wallet: number; cash: number } {
  const charge = opts.charge ?? 0;
  const fee = opts.fee ?? 0;
  const due = opts.due ?? 0;
  if (type === 'cash_out') return { wallet: amount, cash: charge - amount };
  // Cash in and send money: e-money leaves the wallet, the customer hands over cash.
  return { wallet: -(amount + (type === 'send_money' ? fee : 0)), cash: amount + charge - due };
}

/** Estimated commission on a transaction (paisa). */
export function mfsCommission(
  account: Pick<MfsAccountRow, 'cash_in_rate' | 'cash_out_rate' | 'account_type'>,
  type: MfsCustomerType,
  amount: number,
): number {
  // From an agent account, "send money" (a customer sending to someone else's number) is a
  // cash in to that number as far as the provider is concerned, and earns the same commission.
  // A personal account earns nothing for sending.
  const rate =
    type === 'cash_out'
      ? account.cash_out_rate
      : type === 'cash_in' || account.account_type === 'agent'
        ? account.cash_in_rate
        : 0;
  return rate > 0 ? mulDiv(amount, rate, PER_THOUSAND) : 0;
}

/** The number as typed if it is not a valid Bangladeshi mobile (kept, so nothing is lost). */
function cleanPhone(phone: string | null | undefined): string | null {
  const typed = phone?.trim();
  if (!typed) return null;
  return normalisePhone(typed) ?? toEnglishDigits(typed);
}

/** TrxIDs are compared and stored in capitals, without spaces around them. */
function cleanTrx(trxId: string | null | undefined): string | null {
  return trxId?.trim().toUpperCase() || null;
}

/**
 * The same transaction must not be written twice (once by hand and once more from its SMS):
 * the wallet would be wrong by the whole amount. A cancelled entry does not count.
 */
async function ensureNewTrx(db: Db, trxId: string | null): Promise<void> {
  if (!trxId) return;
  const rows = await db.query<{ id: string }>(
    `SELECT t.id FROM mfs_transactions t
     WHERE t.deleted = 0 AND t.trx_id = ? COLLATE NOCASE AND t.void_of IS NULL
       AND NOT EXISTS (SELECT 1 FROM mfs_transactions r WHERE r.void_of = t.id AND r.deleted = 0)
     LIMIT 1`,
    [trxId],
  );
  if (rows[0]) throw new RepoError('mfsDuplicateTrx');
}

export function recordMfsTxn(ctx: RepoCtx, input: MfsTxnInput): Promise<string> {
  return serial(() => recordMfsTxnNow(ctx, input));
}

async function recordMfsTxnNow(ctx: RepoCtx, input: MfsTxnInput): Promise<string> {
  const amount = input.amount;
  const charge = input.charge ?? 0;
  const fee = input.fee ?? 0;
  const due = input.due ?? 0;
  for (const [value, min] of [
    [amount, 1],
    [charge, 0],
    [fee, 0],
    [due, 0],
  ] as const) {
    if (!Number.isInteger(value) || value < min) throw new RepoError('badAmount');
  }
  const account = await getMfsAccount(ctx.db, input.accountId);
  if (!account || !account.is_active) throw new RepoError('notFound');
  if (due > 0) {
    if (input.type === 'cash_out') throw new RepoError('badAmount');
    if (!input.customerId) throw new RepoError('mfsDueNeedsCustomer');
    if (due > amount + charge) throw new RepoError('badAmount');
  }
  let phone = cleanPhone(input.customerPhone);
  if (input.customerId) {
    const rows = await ctx.db.query<{ phone: string | null }>(
      'SELECT phone FROM customers WHERE id = ? AND deleted = 0',
      [input.customerId],
    );
    if (!rows[0]) throw new RepoError('notFound');
    phone ??= rows[0].phone;
  }

  const trxId = cleanTrx(input.trxId);
  await ensureNewTrx(ctx.db, trxId);

  const effect = mfsEffect(input.type, amount, { charge, fee, due });
  if (account.balance + effect.wallet < 0 && !input.allowLowWallet) {
    throw new RepoError('mfsLowWallet');
  }

  const at = toDhakaIso(ctx.now());
  const batch = new SyncBatch(ctx);
  const id = batch.insert('mfs_transactions', {
    account_id: account.id,
    txn_type: input.type,
    amount,
    wallet_delta: effect.wallet,
    cash_delta: effect.cash,
    charge,
    fee: input.type === 'send_money' ? fee : 0,
    commission_est: mfsCommission(account, input.type, amount),
    due_amount: due,
    customer_id: input.customerId ?? null,
    customer_phone: phone,
    trx_id: trxId,
    txn_at: at,
    note: input.note?.trim() || null,
  });
  if (due > 0 && input.customerId) {
    // Unpaid mobile-banking money joins the customer's ordinary due (বাকি).
    batch.insert('customer_ledger', {
      customer_id: input.customerId,
      entry_type: 'adjustment',
      amount: due,
      ref_type: 'mfs_txn',
      ref_id: id,
      entry_at: at,
      note: input.note?.trim() || null,
    });
  }
  await batch.commit();
  return id;
}

// ───────── the providers' agents (DSR): float and its money ─────────

export const MFS_AGENT_TYPES = ['b2b_buy', 'b2b_return', 'agent_payment', 'agent_receipt'] as const;
export type MfsAgentType = (typeof MFS_AGENT_TYPES)[number];

async function mfsCompany(db: Db, id: string): Promise<{ id: string; mfs_provider: string }> {
  const rows = await db.query<{ id: string; mfs_provider: string | null }>(
    'SELECT id, mfs_provider FROM companies WHERE id = ? AND deleted = 0',
    [id],
  );
  if (!rows[0]?.mfs_provider) throw new RepoError('notFound');
  return { id: rows[0].id, mfs_provider: rows[0].mfs_provider };
}

/**
 * E-money taken from an agent (`b2b_buy`) or given back (`b2b_return`). `cash` is what changes
 * hands right now; the rest goes on the distributor's account, the same payable ledger the
 * medicine companies use, so its statement and balance work unchanged.
 */
export async function recordAgentFloat(
  ctx: RepoCtx,
  input: {
    accountId: string;
    companyId: string;
    srId?: string | null;
    type: 'b2b_buy' | 'b2b_return';
    amount: number;
    /** Cash paid (buy) or received (return) now; 0…amount. */
    cash: number;
    trxId?: string | null;
    note?: string | null;
    allowLowWallet?: boolean;
  },
): Promise<string> {
  const { amount, cash } = input;
  if (!Number.isInteger(amount) || amount <= 0) throw new RepoError('badAmount');
  if (!Number.isInteger(cash) || cash < 0 || cash > amount) throw new RepoError('badAmount');
  const account = await getMfsAccount(ctx.db, input.accountId);
  if (!account || !account.is_active) throw new RepoError('notFound');
  const company = await mfsCompany(ctx.db, input.companyId);
  if (company.mfs_provider !== account.provider) throw new RepoError('mfsWrongAgent');
  const buy = input.type === 'b2b_buy';
  if (!buy && account.balance - amount < 0 && !input.allowLowWallet) {
    throw new RepoError('mfsLowWallet');
  }

  const trxId = cleanTrx(input.trxId);
  await ensureNewTrx(ctx.db, trxId);

  // + = the shop owes the distributor more.
  const owed = buy ? amount - cash : cash - amount;
  const at = toDhakaIso(ctx.now());
  const note = input.note?.trim() || null;
  const batch = new SyncBatch(ctx);
  const id = batch.insert('mfs_transactions', {
    account_id: account.id,
    txn_type: input.type,
    amount,
    wallet_delta: buy ? amount : -amount,
    cash_delta: buy ? -cash : cash,
    due_amount: owed,
    company_id: company.id,
    sr_id: input.srId || null,
    trx_id: trxId,
    txn_at: at,
    note,
  });
  if (owed !== 0) {
    batch.insert('supplier_ledger', {
      company_id: company.id,
      entry_type: buy ? 'purchase_due' : 'return_credit',
      amount: owed,
      ref_type: 'mfs_txn',
      ref_id: id,
      entry_at: at,
      note,
    });
  }
  await batch.commit();
  return id;
}

/**
 * Cash paid to an agent for float taken earlier (`pay`), or cash an agent hands over when the
 * distributor owes the shop (`receive`). The notes come from the mobile-banking drawer, so the
 * ledger row is marked `mfs_cash` and the shop cash book does not count it.
 */
export async function settleAgent(
  ctx: RepoCtx,
  input: {
    companyId: string;
    srId?: string | null;
    amount: number;
    direction: 'pay' | 'receive';
    note?: string | null;
  },
): Promise<string> {
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new RepoError('badAmount');
  const company = await mfsCompany(ctx.db, input.companyId);
  const pay = input.direction === 'pay';
  const owed = pay ? -input.amount : input.amount;
  const at = toDhakaIso(ctx.now());
  const note = input.note?.trim() || null;
  const batch = new SyncBatch(ctx);
  const id = batch.insert('mfs_transactions', {
    txn_type: pay ? 'agent_payment' : 'agent_receipt',
    amount: input.amount,
    cash_delta: pay ? -input.amount : input.amount,
    due_amount: owed,
    company_id: company.id,
    sr_id: input.srId || null,
    txn_at: at,
    note,
  });
  batch.insert('supplier_ledger', {
    company_id: company.id,
    entry_type: 'payment',
    amount: owed,
    method: 'mfs_cash',
    ref_type: 'mfs_txn',
    ref_id: id,
    entry_at: at,
    note,
  });
  await batch.commit();
  return id;
}

// ───────── wallet upkeep: counted balance, commission ─────────

/**
 * "ব্যালেন্স মিলান": the owner types what the provider's app shows; the difference is saved as
 * a correction. The first time, this is how the starting balance is entered.
 * Returns the difference (0 = already right, nothing saved).
 */
export async function setWalletBalance(
  ctx: RepoCtx,
  input: { accountId: string; actual: number; note?: string | null },
): Promise<number> {
  if (!Number.isInteger(input.actual) || input.actual < 0) throw new RepoError('badAmount');
  const account = await getMfsAccount(ctx.db, input.accountId);
  if (!account) throw new RepoError('notFound');
  const diff = input.actual - account.balance;
  if (diff === 0) return 0;
  const batch = new SyncBatch(ctx);
  batch.insert('mfs_transactions', {
    account_id: account.id,
    txn_type: 'adjustment',
    amount: Math.abs(diff),
    wallet_delta: diff,
    txn_at: toDhakaIso(ctx.now()),
    note: input.note?.trim() || null,
  });
  await batch.commit();
  return diff;
}

/** Commission the provider credited to the wallet. */
export async function addMfsCommission(
  ctx: RepoCtx,
  input: { accountId: string; amount: number; note?: string | null },
): Promise<string> {
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new RepoError('badAmount');
  if (!(await getMfsAccount(ctx.db, input.accountId))) throw new RepoError('notFound');
  const batch = new SyncBatch(ctx);
  const id = batch.insert('mfs_transactions', {
    account_id: input.accountId,
    txn_type: 'commission',
    amount: input.amount,
    wallet_delta: input.amount,
    txn_at: toDhakaIso(ctx.now()),
    note: input.note?.trim() || null,
  });
  await batch.commit();
  return id;
}

// ───────── the mobile-banking cash drawer ─────────

/** Moves notes between the shop drawer and the mobile-banking drawer. One row, both drawers. */
export async function transferMfsCash(
  ctx: RepoCtx,
  input: { amount: number; direction: 'toMfs' | 'toShop'; note?: string | null },
): Promise<string> {
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new RepoError('badAmount');
  const batch = new SyncBatch(ctx);
  const id = batch.insert('mfs_transactions', {
    txn_type: 'transfer',
    amount: input.amount,
    cash_delta: input.direction === 'toMfs' ? input.amount : -input.amount,
    txn_at: toDhakaIso(ctx.now()),
    note: input.note?.trim() || null,
  });
  await batch.commit();
  return id;
}

/** Cash in the mobile-banking drawer right now (paisa). */
export async function mfsCashBalance(db: Db): Promise<number> {
  const rows = await db.query<{ v: number | null }>(
    'SELECT SUM(cash_delta) AS v FROM mfs_transactions WHERE deleted = 0',
  );
  return rows[0]?.v ?? 0;
}

/** "ক্যাশ মিলান" for this drawer: the counted amount; the difference is saved as a correction. */
export async function setMfsCash(
  ctx: RepoCtx,
  input: { actual: number; note?: string | null },
): Promise<number> {
  if (!Number.isInteger(input.actual) || input.actual < 0) throw new RepoError('badAmount');
  const diff = input.actual - (await mfsCashBalance(ctx.db));
  if (diff === 0) return 0;
  const batch = new SyncBatch(ctx);
  batch.insert('mfs_transactions', {
    txn_type: 'adjustment',
    amount: Math.abs(diff),
    cash_delta: diff,
    txn_at: toDhakaIso(ctx.now()),
    note: input.note?.trim() || null,
  });
  await batch.commit();
  return diff;
}

export interface MfsDayCash {
  opening: number;
  /** Cash customers handed over (cash in, send money, charges). */
  fromCustomers: number;
  /** Cash given to customers (cash out). */
  toCustomers: number;
  fromShop: number;
  toShop: number;
  /** Cash paid to, minus cash received from, the providers' agents. */
  agents: number;
  /** Corrections after counting (may be negative). */
  adjusted: number;
  closing: number;
}

/** The mobile-banking drawer for one day. Cancelled transactions net out to nothing. */
export async function getMfsDayCash(db: Db, day: Ymd): Promise<MfsDayCash> {
  const before = await db.query<{ v: number | null }>(
    'SELECT SUM(cash_delta) AS v FROM mfs_transactions WHERE deleted = 0 AND txn_at < ?',
    [dayStart(day)],
  );
  const rows = await db.query<{ txn_type: MfsTxnType; plus: number; minus: number }>(
    `SELECT txn_type, SUM(CASE WHEN cash_delta > 0 THEN cash_delta ELSE 0 END) AS plus,
            SUM(CASE WHEN cash_delta < 0 THEN -cash_delta ELSE 0 END) AS minus
     FROM mfs_transactions WHERE deleted = 0 AND txn_at BETWEEN ? AND ? GROUP BY txn_type`,
    [dayStart(day), dayEnd(day)],
  );
  const of = (...types: MfsTxnType[]) =>
    rows.filter((r) => types.includes(r.txn_type)).reduce((s, r) => s + r.plus - r.minus, 0);
  const transfer = rows.find((r) => r.txn_type === 'transfer');
  const customers = of('cash_in', 'cash_out', 'send_money');
  const cashOut = of('cash_out');
  const opening = before[0]?.v ?? 0;
  const day1: Omit<MfsDayCash, 'closing'> = {
    opening,
    fromCustomers: customers - cashOut,
    toCustomers: -cashOut,
    fromShop: transfer?.plus ?? 0,
    toShop: transfer?.minus ?? 0,
    agents: 0 - of(...MFS_AGENT_TYPES),
    adjusted: of('adjustment'),
  };
  return {
    ...day1,
    closing:
      opening +
      day1.fromCustomers -
      day1.toCustomers +
      day1.fromShop -
      day1.toShop -
      day1.agents +
      day1.adjusted,
  };
}

// ───────── cancel ─────────

/** Cancels a transaction with a reversal row; a customer's unpaid part comes off their due. */
export function voidMfsTxn(ctx: RepoCtx, id: string): Promise<void> {
  return serial(() => voidMfsTxnNow(ctx, id));
}

async function voidMfsTxnNow(ctx: RepoCtx, id: string): Promise<void> {
  const rows = await ctx.db.query<{
    id: string;
    account_id: string | null;
    txn_type: MfsTxnType;
    amount: number;
    wallet_delta: number;
    cash_delta: number;
    charge: number;
    fee: number;
    commission_est: number;
    due_amount: number;
    customer_id: string | null;
    customer_phone: string | null;
    trx_id: string | null;
    company_id: string | null;
    sr_id: string | null;
    void_of: string | null;
    voided: number;
  }>(
    `SELECT t.*, EXISTS (SELECT 1 FROM mfs_transactions r WHERE r.void_of = t.id AND r.deleted = 0) AS voided
     FROM mfs_transactions t WHERE t.id = ? AND t.deleted = 0`,
    [id],
  );
  const txn = rows[0];
  if (!txn) throw new RepoError('notFound');
  if (txn.void_of || txn.voided) throw new RepoError('alreadyVoid');

  const at = toDhakaIso(ctx.now());
  const batch = new SyncBatch(ctx);
  // Fixed ids: the same cancel done on two computers is ONE reversal after sync.
  batch.insert('mfs_transactions', {
    id: derivedId(txn.id, 'void'),
    account_id: txn.account_id,
    txn_type: txn.txn_type,
    amount: txn.amount,
    wallet_delta: -txn.wallet_delta,
    cash_delta: -txn.cash_delta,
    charge: -txn.charge,
    fee: -txn.fee,
    commission_est: -txn.commission_est,
    due_amount: -txn.due_amount,
    customer_id: txn.customer_id,
    customer_phone: txn.customer_phone,
    trx_id: txn.trx_id,
    company_id: txn.company_id,
    sr_id: txn.sr_id,
    void_of: txn.id,
    txn_at: at,
  });
  if (txn.company_id && txn.due_amount !== 0) {
    // An agent row: take its effect off the distributor's account again.
    batch.insert('supplier_ledger', {
      id: derivedId(txn.id, 'void-supplier'),
      company_id: txn.company_id,
      entry_type: 'adjustment',
      amount: -txn.due_amount,
      ref_type: 'mfs_txn',
      ref_id: txn.id,
      entry_at: at,
    });
  }
  if (txn.due_amount > 0 && txn.customer_id) {
    batch.insert('customer_ledger', {
      id: derivedId(txn.id, 'void-customer'),
      customer_id: txn.customer_id,
      entry_type: 'adjustment',
      amount: -txn.due_amount,
      ref_type: 'mfs_txn',
      ref_id: txn.id,
      entry_at: at,
    });
  }
  await batch.commit();
}

// ───────── lists and totals ─────────

export interface MfsTxnRow {
  id: string;
  txn_at: string;
  txn_type: MfsTxnType;
  amount: number;
  wallet_delta: number;
  cash_delta: number;
  charge: number;
  fee: number;
  commission_est: number;
  due_amount: number;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  trx_id: string | null;
  note: string | null;
  account_id: string | null;
  provider: MfsProvider | null;
  account_type: MfsAccountType | null;
  company_id: string | null;
  company_name: string | null;
  sr_name: string | null;
  /** 1 when a reversal row exists for it. */
  voided: number;
}

export interface MfsListOpts {
  from?: Ymd;
  to?: Ymd;
  accountId?: string;
  provider?: MfsProvider;
  type?: MfsTxnType;
  customerId?: string;
  companyId?: string;
  /** Only transactions with the providers' agents. */
  agentsOnly?: boolean;
  search?: string;
  limit?: number;
}

/** Transactions, newest first. Reversal rows themselves are not listed; the original is marked. */
export async function listMfsTxns(db: Db, opts: MfsListOpts = {}): Promise<MfsTxnRow[]> {
  let sql = `
    SELECT t.id, t.txn_at, t.txn_type, t.amount, t.wallet_delta, t.cash_delta, t.charge, t.fee,
           t.commission_est, t.due_amount, t.customer_id, c.name AS customer_name, t.customer_phone,
           t.trx_id, t.note, t.account_id, a.provider, a.account_type,
           t.company_id, co.name AS company_name, sr.name AS sr_name,
           EXISTS (SELECT 1 FROM mfs_transactions r WHERE r.void_of = t.id AND r.deleted = 0) AS voided
    FROM mfs_transactions t
    LEFT JOIN mfs_accounts a ON a.id = t.account_id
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
  if (opts.provider) and('a.provider = ?', opts.provider);
  if (opts.type) and('t.txn_type = ?', opts.type);
  if (opts.customerId) and('t.customer_id = ?', opts.customerId);
  if (opts.companyId) and('t.company_id = ?', opts.companyId);
  if (opts.agentsOnly) and('t.company_id IS NOT NULL');
  if (opts.search?.trim()) {
    const like = likePattern(opts.search);
    await ensureSearchKeys(db);
    and(
      `(t.customer_phone LIKE ? ESCAPE '\\' OR t.trx_id LIKE ? ESCAPE '\\' COLLATE NOCASE
        OR c.search_text LIKE ? ESCAPE '\\' OR co.search_text LIKE ? ESCAPE '\\'
        OR ${soundsLike('c.id')})`,
      like,
      like,
      like,
      like,
      soundLike(opts.search),
    );
  }
  sql += ' ORDER BY t.txn_at DESC, t.id DESC LIMIT ?';
  params.push(opts.limit ?? 5000);
  return db.query<MfsTxnRow>(sql, params);
}

export interface MfsSummary {
  count: number;
  cashIn: number;
  cashOut: number;
  sendMoney: number;
  /** Extra taken from customers, minus provider fees on send money. */
  charges: number;
  /** Estimated commission on the period's cash in and cash out. */
  commissionEst: number;
  /** Commission the providers actually credited. */
  commissionReceived: number;
  /** Given on credit in the period. */
  due: number;
}

/** Totals for a period. A cancelled transaction and its reversal add up to nothing. */
export async function mfsSummary(
  db: Db,
  opts: { from?: Ymd; to?: Ymd; provider?: MfsProvider } = {},
): Promise<MfsSummary> {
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
  if (opts.provider) {
    where += ' AND a.provider = ?';
    params.push(opts.provider);
  }
  // A reversal row carries the same amount with every other figure negated, so it counts as −1.
  const rows = await db.query<{
    txn_type: MfsTxnType;
    n: number;
    amount: number;
    charges: number;
    commission: number;
    due: number;
  }>(
    `SELECT t.txn_type, SUM(CASE WHEN t.void_of IS NULL THEN 1 ELSE -1 END) AS n,
            SUM(CASE WHEN t.void_of IS NULL THEN t.amount ELSE -t.amount END) AS amount,
            SUM(t.charge - t.fee) AS charges, SUM(t.commission_est) AS commission,
            SUM(t.due_amount) AS due
     FROM mfs_transactions t LEFT JOIN mfs_accounts a ON a.id = t.account_id
     WHERE ${where} GROUP BY t.txn_type`,
    params,
  );
  const of = (type: MfsTxnType) => rows.find((r) => r.txn_type === type);
  const customer = MFS_CUSTOMER_TYPES.map(of);
  const total = (pick: (r: NonNullable<ReturnType<typeof of>>) => number) =>
    customer.reduce((s, r) => s + (r ? pick(r) : 0), 0);
  return {
    count: total((r) => r.n),
    cashIn: of('cash_in')?.amount ?? 0,
    cashOut: of('cash_out')?.amount ?? 0,
    sendMoney: of('send_money')?.amount ?? 0,
    charges: total((r) => r.charges),
    commissionEst: total((r) => r.commission),
    commissionReceived: of('commission')?.amount ?? 0,
    due: total((r) => r.due),
  };
}

/** Wallets that have fallen below their warning level. */
export async function lowMfsWallets(db: Db): Promise<MfsAccountRow[]> {
  return (await listMfsAccounts(db)).filter((a) => a.low_alert !== null && a.balance < a.low_alert);
}

// ───────── cash in / cash out per wallet ─────────

export interface MfsWalletFlow {
  account_id: string;
  cashIn: number;
  cashInCount: number;
  cashOut: number;
  cashOutCount: number;
  sendMoney: number;
  sendMoneyCount: number;
}

/** What each wallet did for customers in a period. Cancelled entries net out. */
export async function mfsWalletFlows(
  db: Db,
  opts: { from?: Ymd; to?: Ymd } = {},
): Promise<MfsWalletFlow[]> {
  let where =
    "t.deleted = 0 AND t.account_id IS NOT NULL AND t.txn_type IN ('cash_in','cash_out','send_money')";
  const params: SqlValue[] = [];
  if (opts.from) {
    where += ' AND t.txn_at >= ?';
    params.push(dayStart(opts.from));
  }
  if (opts.to) {
    where += ' AND t.txn_at <= ?';
    params.push(dayEnd(opts.to));
  }
  const sign = 'CASE WHEN t.void_of IS NULL THEN 1 ELSE -1 END';
  const sum = (type: string, what: string) =>
    `COALESCE(SUM(CASE WHEN t.txn_type = '${type}' THEN ${what} * ${sign} END), 0)`;
  return db.query<MfsWalletFlow>(
    `SELECT t.account_id,
            ${sum('cash_in', 't.amount')} AS cashIn, ${sum('cash_in', '1')} AS cashInCount,
            ${sum('cash_out', 't.amount')} AS cashOut, ${sum('cash_out', '1')} AS cashOutCount,
            ${sum('send_money', 't.amount')} AS sendMoney, ${sum('send_money', '1')} AS sendMoneyCount
     FROM mfs_transactions t WHERE ${where} GROUP BY t.account_id ORDER BY t.account_id`,
    params,
  );
}

// ───────── daily limit per customer number (a warning, never a block) ─────────

export interface MfsLimits {
  /** Paisa one number may cash in / cash out in a day before the app warns; 0 = no warning. */
  cashIn: number;
  cashOut: number;
}

/** Kept per computer, like the other display and sale settings. */
export async function getMfsLimits(db: Db): Promise<MfsLimits> {
  const raw = await getAllSettings(db);
  return {
    cashIn: Number(raw.mfs_limit_cash_in ?? 0) || 0,
    cashOut: Number(raw.mfs_limit_cash_out ?? 0) || 0,
  };
}

export async function setMfsLimits(db: Db, limits: MfsLimits): Promise<void> {
  for (const v of [limits.cashIn, limits.cashOut]) {
    if (!Number.isInteger(v) || v < 0) throw new RepoError('badAmount');
  }
  await setSettings(db, {
    mfs_limit_cash_in: String(limits.cashIn),
    mfs_limit_cash_out: String(limits.cashOut),
  });
}

/** What one customer number has already done on a day, cancelled entries left out. */
export async function mfsDayTotalForPhone(
  db: Db,
  phone: string,
  day: Ymd,
): Promise<{ cashIn: number; cashOut: number }> {
  const number = normalisePhone(phone);
  if (!number) return { cashIn: 0, cashOut: 0 };
  const rows = await db.query<{ txn_type: MfsTxnType; v: number }>(
    `SELECT txn_type, SUM(CASE WHEN void_of IS NULL THEN amount ELSE -amount END) AS v
     FROM mfs_transactions
     WHERE deleted = 0 AND customer_phone = ? AND txn_at BETWEEN ? AND ?
       AND txn_type IN ('cash_in', 'cash_out', 'send_money')
     GROUP BY txn_type`,
    [number, dayStart(day), dayEnd(day)],
  );
  const of = (type: MfsTxnType) => rows.find((r) => r.txn_type === type)?.v ?? 0;
  return { cashIn: of('cash_in') + of('send_money'), cashOut: of('cash_out') };
}

// ───────── reports ─────────

export interface MfsReportRow {
  label: string;
  count: number;
  cashIn: number;
  cashOut: number;
  sendMoney: number;
  /** Estimated commission plus extra charges, minus provider fees. */
  earned: number;
  /** Commission the providers actually credited. */
  commission: number;
}

/** Mobile banking by day, by month or by provider. Cancelled entries net out. */
export function mfsReport(
  db: Db,
  range: { from: Ymd; to: Ymd },
  by: 'day' | 'month' | 'provider',
): Promise<MfsReportRow[]> {
  const label =
    by === 'day'
      ? 'substr(t.txn_at, 1, 10)'
      : by === 'month'
        ? 'substr(t.txn_at, 1, 7)'
        : "COALESCE(a.provider, 'other')";
  const signed = 'CASE WHEN t.void_of IS NULL THEN t.amount ELSE -t.amount END';
  const one = (type: string) =>
    `COALESCE(SUM(CASE WHEN t.txn_type = '${type}' THEN ${signed} END), 0)`;
  return db.query<MfsReportRow>(
    `SELECT ${label} AS label,
            COALESCE(SUM(CASE WHEN t.txn_type IN ('cash_in','cash_out','send_money')
                              THEN CASE WHEN t.void_of IS NULL THEN 1 ELSE -1 END END), 0) AS count,
            ${one('cash_in')} AS cashIn, ${one('cash_out')} AS cashOut, ${one('send_money')} AS sendMoney,
            COALESCE(SUM(t.commission_est + t.charge - t.fee), 0) AS earned,
            ${one('commission')} AS commission
     FROM mfs_transactions t LEFT JOIN mfs_accounts a ON a.id = t.account_id
     WHERE t.deleted = 0 AND t.txn_at BETWEEN ? AND ?
       AND t.txn_type IN ('cash_in','cash_out','send_money','commission')
     GROUP BY label ORDER BY label ${by === 'provider' ? '' : 'DESC'}`,
    [dayStart(range.from), dayEnd(range.to)],
  );
}

/** The agent register: every customer transaction of the period, oldest first, cancelled left out. */
export async function mfsRegister(db: Db, range: { from: Ymd; to: Ymd }): Promise<MfsTxnRow[]> {
  const rows = await listMfsTxns(db, { from: range.from, to: range.to, limit: 20_000 });
  return rows
    .filter((r) => !r.voided && (MFS_CUSTOMER_TYPES as readonly string[]).includes(r.txn_type))
    .reverse();
}
