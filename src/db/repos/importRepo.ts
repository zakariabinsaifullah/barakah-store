import { normalisePhone } from '@/domain/phone';
/** CSV import of products (with opening stock) and customers (with opening due). */
import type { CompanyRow, ProductRow } from '@/db/schema';
import type { ParsedCustomer, ParsedProduct } from '@/domain/importRows';
import { buildSearchText } from '@/domain/search';
import { type RepoCtx, SyncBatch } from './base';
import { createCustomerInto } from './customersRepo';
import { insertProductInto, openingStockInto } from './productsRepo';

const CHUNK = 100;
const key = (
  kind: string,
  name: string,
  strength: string | null,
  form: string | null,
  company: string | null,
) =>
  [
    kind,
    name.trim().toLowerCase(),
    (strength ?? '').trim().toLowerCase(),
    form ?? '',
    company ?? '',
  ].join('|');

export interface ProductImportResult {
  created: number;
  /** Lines skipped because the same product already exists. */
  duplicates: number[];
  companiesCreated: string[];
}

/** Companies named in the file that the shop does not have yet. */
export async function missingCompanies(ctx: RepoCtx, rows: ParsedProduct[]): Promise<string[]> {
  const existing = await ctx.db.query<{ name: string }>(
    'SELECT name FROM companies WHERE deleted = 0',
  );
  const have = new Set(existing.map((c) => c.name.trim().toLowerCase()));
  return [...new Set(rows.map((r) => r.company?.trim()).filter((c): c is string => !!c))].filter(
    (c) => !have.has(c.toLowerCase()),
  );
}

export async function importProducts(
  ctx: RepoCtx,
  rows: ParsedProduct[],
): Promise<ProductImportResult> {
  // Companies first: missing ones are created from the "company" column.
  const companies = await ctx.db.query<Pick<CompanyRow, 'id' | 'name'>>(
    'SELECT id, name FROM companies WHERE deleted = 0',
  );
  const companyId = new Map(companies.map((c) => [c.name.trim().toLowerCase(), c.id]));
  const companiesCreated: string[] = [];
  const companyBatch = new SyncBatch(ctx);
  for (const row of rows) {
    const name = row.company?.trim();
    if (!name || companyId.has(name.toLowerCase())) continue;
    companyId.set(
      name.toLowerCase(),
      companyBatch.insert('companies', {
        name,
        kind: row.kind === 'medicine' ? 'pharma' : 'fmcg',
        search_text: buildSearchText(name),
      }),
    );
    companiesCreated.push(name);
  }
  await companyBatch.commit();

  const existing = await ctx.db.query<
    Pick<ProductRow, 'kind' | 'name' | 'strength' | 'dosage_form' | 'company_id'>
  >('SELECT kind, name, strength, dosage_form, company_id FROM products WHERE deleted = 0');
  const seen = new Set(
    existing.map((p) => key(p.kind, p.name, p.strength, p.dosage_form, p.company_id)),
  );

  const duplicates: number[] = [];
  let created = 0;
  for (let start = 0; start < rows.length; start += CHUNK) {
    const batch = new SyncBatch(ctx);
    for (const row of rows.slice(start, start + CHUNK)) {
      const medicine = row.kind === 'medicine';
      const company = row.company
        ? (companyId.get(row.company.trim().toLowerCase()) ?? null)
        : null;
      const form = medicine ? row.dosage_form : null;
      const k = key(row.kind, row.name, medicine ? row.strength : null, form, company);
      if (seen.has(k)) {
        duplicates.push(row.line);
        continue;
      }
      seen.add(k);
      const id = insertProductInto(batch, {
        kind: row.kind,
        name: row.name,
        name_bn: row.name_bn,
        company_id: company,
        generic_name: row.generic_name,
        strength: row.strength,
        dosage_form: form,
        indication: row.indication,
        category: row.category,
        base_unit: row.base_unit,
        pack_unit: row.pack_unit,
        units_per_pack: row.units_per_pack,
        mrp_per_pack: row.mrp_per_pack,
        purchase_price_per_pack: row.purchase_price_per_pack,
        reorder_level: row.reorder_level,
        track_expiry: medicine || !!row.expiry,
        allow_loose_sale: true,
        rx_required: false,
        rack: row.rack,
        barcode: null,
        note: null,
      });
      if (row.opening_qty > 0) {
        await openingStockInto(
          batch,
          ctx,
          {
            productId: id,
            batchNo: row.batch_no,
            expiryDate: row.expiry,
            qty: row.opening_qty,
            purchasePricePerPack: row.purchase_price_per_pack ?? 0,
            mrpPerPack: row.mrp_per_pack,
          },
          { id, track_expiry: medicine || row.expiry ? 1 : 0, units_per_pack: row.units_per_pack },
        );
      }
      created += 1;
    }
    await batch.commit();
  }
  return { created, duplicates, companiesCreated };
}

/**
 * Adds the customers of an import file. A customer already in the shop (same name, phone and
 * village) is skipped, so importing the same file twice — or again after it stopped half-way —
 * never doubles the customers and their opening dues. Returns how many were added.
 */
export async function importCustomers(ctx: RepoCtx, rows: ParsedCustomer[]): Promise<number> {
  const key = (name: string, phone: string | null, village: string | null) =>
    [
      name.trim().toLowerCase(),
      phone ? (normalisePhone(phone) ?? phone.trim()) : '',
      (village ?? '').trim().toLowerCase(),
    ].join('|');
  const existing = await ctx.db.query<{
    name: string;
    phone: string | null;
    village: string | null;
  }>('SELECT name, phone, village FROM customers WHERE deleted = 0');
  const seen = new Set(existing.map((c) => key(c.name, c.phone, c.village)));
  let created = 0;
  for (let start = 0; start < rows.length; start += CHUNK) {
    const batch = new SyncBatch(ctx);
    for (const row of rows.slice(start, start + CHUNK)) {
      const k = key(row.name, row.phone, row.village);
      if (seen.has(k)) continue;
      seen.add(k);
      created += 1;
      createCustomerInto(
        batch,
        ctx,
        {
          name: row.name,
          phone: row.phone,
          village: row.village,
          address: row.address,
          father_or_ref: row.father_or_ref,
          credit_limit: row.credit_limit,
          note: row.note,
          is_vip: false,
        },
        row.opening_due,
      );
    }
    await batch.commit();
  }
  return created;
}
