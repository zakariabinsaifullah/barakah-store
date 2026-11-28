/** Companies (brands / suppliers) and their SRs. */
import type { Db, SqlValue } from '@/db/client';
import type { CompanyKind, CompanyRow, SrRow } from '@/db/schema';
import { normalisePhone } from '@/domain/phone';
import { buildSearchText, likePattern } from '@/domain/search';
import { type RepoCtx, SyncBatch } from './base';
import { RepoError } from './errors';
import { ensureSearchKeys, soundLike, soundsLike } from './searchRepo';

export interface CompanyInput {
  name: string;
  name_bn: string | null;
  kind: CompanyKind;
  phone: string | null;
  address: string | null;
  note: string | null;
  /** A mobile-banking distributor (bKash, Nagad, Rocket); its SRs are the agents. */
  mfs_provider?: string | null;
  /** A recharge (Flexiload) distributor; its SRs bring the load. */
  recharge_operator?: string | null;
}

/** Which sidebar sub-menu a company belongs to. */
export type CompanyGroup = 'medicine' | 'variety' | 'mfs' | 'recharge';

/** Mobile-banking distributors first; then `pharma` is medicine and every other kind variety. */
export function companyGroupOf(company: {
  kind: CompanyKind;
  mfs_provider?: string | null;
  recharge_operator?: string | null;
}): CompanyGroup {
  if (company.mfs_provider) return 'mfs';
  if (company.recharge_operator) return 'recharge';
  return company.kind === 'pharma' ? 'medicine' : 'variety';
}

export interface CompanyListRow extends CompanyRow {
  sr_count: number;
  /** Active SR names, one per line; null when there are none. */
  sr_names: string | null;
  /** Their mobiles, one per line in the same order ("—" when an SR has none). */
  sr_phones: string | null;
  product_count: number;
  /** Paisa the shop owes this company. */
  balance: number;
}

const LIST_SQL = `
  SELECT c.*,
    (SELECT COUNT(*) FROM srs s
      WHERE s.company_id = c.id AND s.deleted = 0 AND s.is_active = 1) AS sr_count,
    (SELECT group_concat(s.name, char(10) ORDER BY s.name, s.id) FROM srs s
      WHERE s.company_id = c.id AND s.deleted = 0 AND s.is_active = 1) AS sr_names,
    (SELECT group_concat(COALESCE(s.phone, '—'), char(10) ORDER BY s.name, s.id) FROM srs s
      WHERE s.company_id = c.id AND s.deleted = 0 AND s.is_active = 1) AS sr_phones,
    (SELECT COUNT(*) FROM products p
      WHERE p.company_id = c.id AND p.deleted = 0 AND p.is_active = 1) AS product_count,
    COALESCE((SELECT b.balance FROM v_supplier_balance b WHERE b.company_id = c.id), 0) AS balance
  FROM companies c
  WHERE c.deleted = 0`;

export async function listCompanies(
  db: Db,
  opts: {
    search?: string;
    includeInactive?: boolean;
    group?: CompanyGroup;
    /** Without a group, service companies (mobile banking, recharge) are left out unless this is set. */
    includeMfs?: boolean;
  } = {},
): Promise<CompanyListRow[]> {
  let sql = LIST_SQL;
  const params: SqlValue[] = [];
  if (!opts.includeInactive) sql += ' AND c.is_active = 1';
  // Service companies (mobile banking, recharge) are not goods suppliers.
  const goods = ' AND c.mfs_provider IS NULL AND c.recharge_operator IS NULL';
  if (opts.group === 'mfs') sql += ' AND c.mfs_provider IS NOT NULL';
  else if (opts.group === 'recharge') sql += ' AND c.recharge_operator IS NOT NULL';
  else if (opts.group)
    sql += `${goods} AND c.kind ${opts.group === 'medicine' ? '=' : '<>'} 'pharma'`;
  else if (!opts.includeMfs) sql += goods;
  if (opts.search?.trim()) {
    // A company is also found by the name or mobile of one of its SRs.
    const like = likePattern(opts.search);
    await ensureSearchKeys(db);
    sql += ` AND (c.search_text LIKE ? ESCAPE '\\' OR ${soundsLike('c.id')} OR EXISTS (
        SELECT 1 FROM srs s WHERE s.company_id = c.id AND s.deleted = 0
          AND (s.name LIKE ? ESCAPE '\\' OR s.phone LIKE ? ESCAPE '\\' OR s.phone2 LIKE ? ESCAPE '\\'
            OR ${soundsLike('s.id')})))`;
    params.push(like, soundLike(opts.search), like, like, like, soundLike(opts.search));
  }
  sql += ' ORDER BY c.is_active DESC, c.name COLLATE NOCASE';
  return db.query<CompanyListRow>(sql, params);
}

export async function getCompany(db: Db, id: string): Promise<CompanyListRow | null> {
  const rows = await db.query<CompanyListRow>(`${LIST_SQL} AND c.id = ?`, [id]);
  return rows[0] ?? null;
}

function cleanPhone(phone: string | null): string | null {
  if (!phone?.trim()) return null;
  const p = normalisePhone(phone);
  if (!p) throw new RepoError('badPhone');
  return p;
}

async function assertUniqueName(db: Db, name: string, exceptId?: string): Promise<void> {
  const rows = await db.query<{ id: string }>(
    'SELECT id FROM companies WHERE deleted = 0 AND name = ? COLLATE NOCASE AND id <> ?',
    [name.trim(), exceptId ?? ''],
  );
  if (rows.length > 0) throw new RepoError('duplicateCompany');
}

function companyColumns(input: CompanyInput) {
  const name = input.name.trim();
  if (!name) throw new RepoError('required');
  return {
    name,
    name_bn: input.name_bn?.trim() || null,
    kind: input.kind,
    phone: cleanPhone(input.phone),
    address: input.address?.trim() || null,
    note: input.note?.trim() || null,
    search_text: buildSearchText(name, input.name_bn),
    ...(input.mfs_provider !== undefined ? { mfs_provider: input.mfs_provider || null } : {}),
    ...(input.recharge_operator !== undefined
      ? { recharge_operator: input.recharge_operator || null }
      : {}),
  };
}

export async function createCompany(ctx: RepoCtx, input: CompanyInput): Promise<string> {
  await assertUniqueName(ctx.db, input.name);
  const batch = new SyncBatch(ctx);
  const id = batch.insert('companies', companyColumns(input));
  await batch.commit();
  return id;
}

export async function updateCompany(ctx: RepoCtx, id: string, input: CompanyInput): Promise<void> {
  await assertUniqueName(ctx.db, input.name, id);
  const batch = new SyncBatch(ctx);
  batch.update('companies', id, companyColumns(input));
  await batch.commit();
}

/** Companies are never deleted: products and purchases point at them. */
export async function setCompanyActive(ctx: RepoCtx, id: string, active: boolean): Promise<void> {
  const batch = new SyncBatch(ctx);
  batch.update('companies', id, { is_active: active ? 1 : 0 });
  await batch.commit();
}

// ───────── SRs ─────────

export interface SrInput {
  name: string;
  phone: string | null;
  phone2: string | null;
  /** Weekday numbers, 0 = Sunday … 6 = Saturday. */
  visit_days: number[];
  visit_note: string | null;
  note: string | null;
}

export function parseVisitDays(json: string): number[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) : [];
  } catch {
    return [];
  }
}

function srColumns(input: SrInput) {
  const name = input.name.trim();
  if (!name) throw new RepoError('required');
  const days = [...new Set(input.visit_days)].filter((d) => d >= 0 && d <= 6).sort();
  return {
    name,
    phone: cleanPhone(input.phone),
    phone2: cleanPhone(input.phone2),
    visit_days: JSON.stringify(days),
    visit_note: input.visit_note?.trim() || null,
    note: input.note?.trim() || null,
  };
}

export async function listSrs(db: Db, companyId: string): Promise<SrRow[]> {
  return db.query<SrRow>(
    'SELECT * FROM srs WHERE company_id = ? AND deleted = 0 ORDER BY is_active DESC, name COLLATE NOCASE',
    [companyId],
  );
}

export async function createSr(ctx: RepoCtx, companyId: string, input: SrInput): Promise<string> {
  if (!(await getCompany(ctx.db, companyId))) throw new RepoError('notFound');
  const batch = new SyncBatch(ctx);
  const id = batch.insert('srs', { company_id: companyId, ...srColumns(input) });
  await batch.commit();
  return id;
}

export async function updateSr(ctx: RepoCtx, id: string, input: SrInput): Promise<void> {
  const batch = new SyncBatch(ctx);
  batch.update('srs', id, srColumns(input));
  await batch.commit();
}

/** Removes an SR from the lists (soft delete; old purchases keep their link). */
export async function removeSr(ctx: RepoCtx, id: string): Promise<void> {
  const batch = new SyncBatch(ctx);
  batch.softDelete('srs', id);
  await batch.commit();
}
