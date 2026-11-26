/**
 * Reads the product and customer CSV templates (docs/templates). Headers may be in English or
 * Bangla. Every problem is reported with its line number; nothing is guessed.
 */
import { parseExpiryInput, type Ymd } from './dates';
import { parseIntLoose } from './digits';
import { toPaisa } from './money';
import { normalisePhone } from './phone';

export interface RowError {
  /** Line in the file, counting the header as line 1. */
  line: number;
  /** i18n key under import.error.* */
  key: string;
  column: string;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** canonical column → accepted header names (lower case). */
const PRODUCT_HEADERS: Record<string, string[]> = {
  kind: ['kind', 'ধরন'],
  name: ['name', 'নাম', 'পণ্যের নাম'],
  name_bn: ['name_bn', 'বাংলা নাম'],
  company: ['company', 'কোম্পানি'],
  generic_name: ['generic_name', 'generic', 'জেনেরিক', 'জেনেরিক নাম'],
  strength: ['strength', 'পাওয়ার'],
  dosage_form: ['dosage_form', 'form', 'ফর্ম'],
  indication: ['indication', 'use_for', 'কী কাজে লাগে', 'কাজ'],
  category: ['category', 'ক্যাটাগরি'],
  base_unit: ['base_unit', 'ছোট একক'],
  pack_unit: ['pack_unit', 'প্যাক'],
  units_per_pack: ['units_per_pack', 'প্যাকে কত'],
  mrp_per_pack: ['mrp_per_pack', 'mrp', 'এমআরপি'],
  purchase_price_per_pack: ['purchase_price_per_pack', 'cost', 'কেনা দাম'],
  reorder_level: ['reorder_level', 'সর্বনিম্ন স্টক'],
  rack: ['rack', 'তাক'],
  batch_no: ['batch_no', 'batch', 'ব্যাচ'],
  expiry: ['expiry', 'মেয়াদ'],
  opening_qty_packs: ['opening_qty_packs', 'স্টক প্যাক'],
  opening_qty_loose: ['opening_qty_loose', 'স্টক খুচরা'],
};

const CUSTOMER_HEADERS: Record<string, string[]> = {
  name: ['name', 'নাম'],
  phone: ['phone', 'mobile', 'মোবাইল'],
  village: ['village', 'গ্রাম'],
  address: ['address', 'ঠিকানা'],
  father_or_ref: ['father_or_ref', 'পরিচয়'],
  credit_limit: ['credit_limit', 'বাকির সীমা'],
  opening_due: ['opening_due', 'আগের বাকি'],
  note: ['note', 'নোট'],
};

const KINDS: Record<string, 'medicine' | 'variety'> = {
  medicine: 'medicine',
  মেডিসিন: 'medicine',
  variety: 'variety',
  ভ্যারাইটিজ: 'variety',
};
const UNITS: Record<string, string> = {
  পিস: 'pcs',
  piece: 'pcs',
  pc: 'pcs',
  পাতা: 'strip',
  বক্স: 'box',
  বোতল: 'bottle',
  প্যাকেট: 'packet',
  টিউব: 'tube',
  কার্টন: 'carton',
};
const FORMS: Record<string, string> = {
  ট্যাবলেট: 'tablet',
  ক্যাপসুল: 'capsule',
  সিরাপ: 'syrup',
  সাসপেনশন: 'suspension',
  ইনজেকশন: 'injection',
  ড্রপ: 'drop',
  ক্রিম: 'cream',
  মলম: 'ointment',
  ইনহেলার: 'inhaler',
  পাউডার: 'powder',
};

/** Maps each known column to its position; a header such as "expiry (MM/YYYY …)" also matches. */
function mapHeaders(header: string[], known: Record<string, string[]>) {
  const index: Record<string, number> = {};
  const unknown: string[] = [];
  header.forEach((raw, i) => {
    const h = norm(raw);
    const hit = Object.entries(known).find(([, names]) =>
      names.some((n) => h === n || h.startsWith(`${n} `) || h.startsWith(`${n}(`)),
    );
    if (hit) index[hit[0]] = i;
    else if (h) unknown.push(raw.trim());
  });
  return { index, unknown };
}

export interface ParsedProduct {
  line: number;
  kind: 'medicine' | 'variety';
  name: string;
  name_bn: string | null;
  company: string | null;
  generic_name: string | null;
  strength: string | null;
  dosage_form: string | null;
  indication: string | null;
  category: string | null;
  base_unit: string;
  pack_unit: string | null;
  units_per_pack: number;
  mrp_per_pack: number;
  purchase_price_per_pack: number | null;
  reorder_level: number;
  rack: string | null;
  batch_no: string | null;
  expiry: Ymd | null;
  /** Opening stock in base units; 0 = none. */
  opening_qty: number;
}

export interface ParseResult<T> {
  rows: T[];
  errors: RowError[];
  /** Columns in the file that the app does not know (they are ignored). */
  unknownHeaders: string[];
  /** Data lines in the file. */
  total: number;
}

export function parseProductRows(table: string[][]): ParseResult<ParsedProduct> {
  const { index, unknown } = mapHeaders(table[0] ?? [], PRODUCT_HEADERS);
  const rows: ParsedProduct[] = [];
  const errors: RowError[] = [];
  table.slice(1).forEach((cells, i) => {
    const line = i + 2;
    const get = (col: string) => (index[col] === undefined ? '' : (cells[index[col]] ?? '').trim());
    const text = (col: string) => get(col) || null;
    const bad: RowError[] = [];
    const fail = (column: string, key: string) => void bad.push({ line, key, column });
    const int = (col: string, fallback: number, min = 0) => {
      if (!get(col)) return fallback;
      const n = parseIntLoose(get(col));
      if (n === null || n < min) fail(col, 'number');
      return n ?? fallback;
    };

    const kind = KINDS[norm(get('kind'))];
    if (!kind) fail('kind', 'kind');
    const name = get('name');
    if (!name) fail('name', 'required');
    const mrp = toPaisa(get('mrp_per_pack'));
    if (mrp === null) fail('mrp_per_pack', get('mrp_per_pack') ? 'amount' : 'required');
    const cost = get('purchase_price_per_pack') ? toPaisa(get('purchase_price_per_pack')) : null;
    if (get('purchase_price_per_pack') && cost === null) fail('purchase_price_per_pack', 'amount');

    const packUnit = get('pack_unit')
      ? (UNITS[norm(get('pack_unit'))] ?? norm(get('pack_unit')))
      : null;
    const units = int('units_per_pack', 1, 1);
    const hasPack = !!packUnit && units > 1;
    const expiry = get('expiry') ? parseExpiryInput(get('expiry')) : null;
    if (get('expiry') && !expiry) fail('expiry', 'expiry');
    const packs = int('opening_qty_packs', 0);
    const loose = int('opening_qty_loose', 0);
    const openingQty = packs * (hasPack ? units : 1) + loose;
    // Medicine stock always needs an expiry.
    if (
      kind === 'medicine' &&
      openingQty > 0 &&
      !expiry &&
      !bad.some((b) => b.column === 'expiry')
    ) {
      fail('expiry', 'expiryRequired');
    }
    const reorder = int('reorder_level', 0);

    if (bad.length > 0 || !kind || mrp === null) {
      errors.push(...bad);
      return;
    }
    rows.push({
      line,
      kind,
      name,
      name_bn: text('name_bn'),
      company: text('company'),
      generic_name: text('generic_name'),
      strength: text('strength'),
      dosage_form: get('dosage_form')
        ? (FORMS[norm(get('dosage_form'))] ?? norm(get('dosage_form')))
        : null,
      indication: text('indication'),
      category: text('category'),
      base_unit: get('base_unit')
        ? (UNITS[norm(get('base_unit'))] ?? norm(get('base_unit')))
        : 'pcs',
      pack_unit: hasPack ? packUnit : null,
      units_per_pack: hasPack ? units : 1,
      mrp_per_pack: mrp,
      purchase_price_per_pack: cost,
      reorder_level: reorder,
      rack: text('rack'),
      batch_no: text('batch_no'),
      expiry,
      opening_qty: openingQty,
    });
  });
  return { rows, errors, unknownHeaders: unknown, total: Math.max(0, table.length - 1) };
}

export interface ParsedCustomer {
  line: number;
  name: string;
  phone: string | null;
  village: string | null;
  address: string | null;
  father_or_ref: string | null;
  credit_limit: number | null;
  opening_due: number;
  note: string | null;
}

export function parseCustomerRows(table: string[][]): ParseResult<ParsedCustomer> {
  const { index, unknown } = mapHeaders(table[0] ?? [], CUSTOMER_HEADERS);
  const rows: ParsedCustomer[] = [];
  const errors: RowError[] = [];
  table.slice(1).forEach((cells, i) => {
    const line = i + 2;
    const get = (col: string) => (index[col] === undefined ? '' : (cells[index[col]] ?? '').trim());
    const text = (col: string) => get(col) || null;
    const bad: RowError[] = [];
    const money = (col: string) => {
      if (!get(col)) return null;
      const p = toPaisa(get(col));
      if (p === null) bad.push({ line, key: 'amount', column: col });
      return p;
    };
    const name = get('name');
    if (!name) bad.push({ line, key: 'required', column: 'name' });
    const phone = get('phone') ? normalisePhone(get('phone')) : null;
    if (get('phone') && !phone) bad.push({ line, key: 'phone', column: 'phone' });
    const limit = money('credit_limit');
    const due = money('opening_due');
    if (bad.length > 0) {
      errors.push(...bad);
      return;
    }
    rows.push({
      line,
      name,
      phone,
      village: text('village'),
      address: text('address'),
      father_or_ref: text('father_or_ref'),
      credit_limit: limit,
      opening_due: due ?? 0,
      note: text('note'),
    });
  });
  return { rows, errors, unknownHeaders: unknown, total: Math.max(0, table.length - 1) };
}
