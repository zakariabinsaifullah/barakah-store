import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RepoCtx } from '@/db/repos/base';
import { createCompany, createSr, listCompanies } from '@/db/repos/companiesRepo';
import { createCustomer, listCustomers, totalDue } from '@/db/repos/customersRepo';
import { deleteCompany, deleteCustomer, deleteProduct } from '@/db/repos/deleteRepo';
import { ensureDevice } from '@/db/repos/deviceRepo';
import {
  addOpeningStock,
  adjustStock,
  browseProducts,
  createProduct,
  getProduct,
  listAlternatives,
  listBatches,
  listProducts,
  type ProductInput,
  searchProducts,
  updateProduct,
  writeOffExpired,
} from '@/db/repos/productsRepo';
import { seedDemo } from '../../scripts/demoData';
import { createTestDb, type NodeDb } from '../helpers/nodeDb';

const TODAY = '2026-11-26';
let db: NodeDb;
let ctx: RepoCtx;

beforeEach(async () => {
  db = createTestDb();
  ctx = (await ensureDevice(db, 'পিসি', () => new Date('2026-11-26T08:00:00Z'))).ctx;
});
afterEach(() => db.close());

const napa = (over: Partial<ProductInput> = {}): ProductInput => ({
  kind: 'medicine',
  name: 'Napa',
  name_bn: 'নাপা',
  company_id: null,
  generic_name: 'Paracetamol',
  strength: '500 mg',
  dosage_form: 'tablet',
  category: null,
  base_unit: 'pcs',
  pack_unit: 'strip',
  units_per_pack: 10,
  mrp_per_pack: 1200,
  purchase_price_per_pack: 1020,
  reorder_level: 50,
  track_expiry: true,
  allow_loose_sale: true,
  rx_required: false,
  rack: null,
  barcode: null,
  note: null,
  ...over,
});

describe('stock', () => {
  it('opening stock, adjustment and expired write-off keep stock right', async () => {
    const id = await createProduct(ctx, napa());
    const stock = (qty: number, expiryDate: string, batchNo = 'B1') =>
      addOpeningStock(ctx, {
        productId: id,
        batchNo,
        expiryDate,
        qty,
        purchasePricePerPack: 1020,
        mrpPerPack: 1200,
      });
    await stock(100, '2027-08-31');
    await stock(53, '2027-08-31'); // same batch + expiry → added to the same batch
    await stock(40, '2026-10-31', 'OLD'); // already expired

    let batches = await listBatches(db, id);
    expect(batches.map((b) => [b.batch_no, b.qty])).toEqual([
      ['OLD', 40],
      ['B1', 153],
    ]);
    // Nearest expiry counts batches that still have stock, including the expired one.
    expect(await getProduct(db, id)).toMatchObject({
      stock_qty: 193,
      nearest_expiry: '2026-10-31',
    });

    const b1 = batches[1]!.batch_id;
    expect(await adjustStock(ctx, { batchId: b1, actualQty: 150, reason: 'count' })).toBe(-3);
    await expect(
      adjustStock(ctx, { batchId: b1, actualQty: 150, reason: 'count' }),
    ).rejects.toThrow('noChange');
    await expect(writeOffExpired(ctx, b1, TODAY)).rejects.toThrow('notExpired');
    expect(await writeOffExpired(ctx, batches[0]!.batch_id, TODAY)).toBe(40);
    await expect(writeOffExpired(ctx, batches[0]!.batch_id, TODAY)).rejects.toThrow('noStock');

    batches = await listBatches(db, id);
    expect(batches.map((b) => b.qty)).toEqual([0, 150]);
    expect(await getProduct(db, id)).toMatchObject({
      stock_qty: 150,
      nearest_expiry: '2027-08-31',
    });
    // History is append-only: 3 openings + 1 adjustment + 1 write-off.
    expect(await db.query('SELECT id FROM stock_movements')).toHaveLength(5);
  });

  it('needs an expiry for medicine and refuses bad quantities', async () => {
    const id = await createProduct(ctx, napa());
    const base = { productId: id, batchNo: null, purchasePricePerPack: 0, mrpPerPack: 1200 };
    await expect(addOpeningStock(ctx, { ...base, expiryDate: null, qty: 10 })).rejects.toThrow(
      'expiryRequired',
    );
    await expect(
      addOpeningStock(ctx, { ...base, expiryDate: '2027-01-31', qty: 0 }),
    ).rejects.toThrow('badQty');
    expect(await db.query('SELECT id FROM batches')).toEqual([]);
  });
});

describe('products', () => {
  it('blocks duplicates, ranks search and finds alternatives', async () => {
    const square = await createCompany(ctx, {
      name: 'Square',
      name_bn: null,
      kind: 'pharma',
      phone: null,
      address: null,
      note: null,
    });
    const napaId = await createProduct(ctx, napa());
    await expect(createProduct(ctx, napa({ name: 'napa' }))).rejects.toThrow('duplicateProduct');
    const aceId = await createProduct(
      ctx,
      napa({ name: 'Ace', name_bn: null, company_id: square }),
    );
    await createProduct(
      ctx,
      napa({ name: 'Ace Plus', name_bn: null, generic_name: 'Paracetamol + Caffeine' }),
    );
    await createProduct(ctx, napa({ name: 'Renapa', name_bn: null, strength: '250 mg' }));

    const names = async (search: string) =>
      (await listProducts(db, { kind: 'medicine', today: TODAY, search })).map((p) => p.name);
    expect(await names('napa')).toEqual(['Napa', 'Renapa']); // prefix match first
    expect(await names('নাপা')).toEqual(['Napa']);
    expect(await names('৫০০')).toEqual(['Ace', 'Ace Plus', 'Napa']); // Bangla digits
    expect(await names('square')).toEqual(['Ace']); // by company
    expect(await names('paracetamol')).toHaveLength(4);
    // What a medicine is used for is saved and can be searched.
    await updateProduct(ctx, napaId, napa({ indication: 'জ্বর, ব্যথা' }));
    expect(await names('জ্বর')).toEqual(['Napa']);
    expect((await getProduct(db, napaId))!.indication).toBe('জ্বর, ব্যথা');
    expect(await listProducts(db, { kind: 'variety', today: TODAY })).toEqual([]);

    // Alternatives need the same generic + strength + form AND stock.
    const napaRow = (await getProduct(db, napaId))!;
    expect(await listAlternatives(db, napaRow)).toEqual([]);
    await addOpeningStock(ctx, {
      productId: aceId,
      batchNo: 'A1',
      expiryDate: '2027-01-31',
      qty: 30,
      purchasePricePerPack: 1000,
      mrpPerPack: 1200,
    });
    expect((await listAlternatives(db, napaRow)).map((p) => p.name)).toEqual(['Ace']);

    const low = await listProducts(db, { kind: 'medicine', today: TODAY, filter: 'low' });
    expect(low.map((p) => p.name)).toEqual(['Ace']); // 30 ≤ reorder level 50
    const out = await listProducts(db, { kind: 'medicine', today: TODAY, filter: 'out' });
    expect(out).toHaveLength(3);
  });
});

describe('companies', () => {
  it('splits medicine and variety companies and finds a company by its SR', async () => {
    const company = (name: string, kind: 'pharma' | 'fmcg' | 'distributor') =>
      createCompany(ctx, { name, name_bn: null, kind, phone: null, address: null, note: null });
    const square = await company('Square', 'pharma');
    await company('Unilever', 'fmcg');
    await company('Local Agency', 'distributor');
    await createSr(ctx, square, {
      name: 'সোহেল',
      phone: '01712345678',
      phone2: null,
      visit_days: [6, 2],
      visit_note: null,
      note: null,
    });

    const names = async (opts: Parameters<typeof listCompanies>[1]) =>
      (await listCompanies(db, opts)).map((c) => c.name);
    expect(await names({ group: 'medicine' })).toEqual(['Square']);
    expect(await names({ group: 'variety' })).toEqual(['Local Agency', 'Unilever']);
    expect(await names({ search: 'সোহেল' })).toEqual(['Square']);
    expect(await names({ search: '০১৭১২' })).toEqual(['Square']);
    expect(await names({ group: 'variety', search: 'সোহেল' })).toEqual([]);
    // Either script finds it: English typing for a Bangla name, Bangla typing for an English one.
    expect(await names({ search: 'sohel' })).toEqual(['Square']);
    expect(await names({ search: 'স্কয়ার' })).toEqual(['Square']);
    await createProduct(ctx, napa({ name_bn: null, company_id: square }));
    const found = async (term: string) => (await searchProducts(db, term)).map((r) => r.name);
    expect(await found('নাপা')).toEqual(['Napa']);
    expect(await found('প্যারাসিটামল')).toEqual(['Napa']);
    expect(await found('স্কয়ার')).toEqual(['Napa']); // by its company
    expect(await found('সেকলো')).toEqual([]);
    // The dropdown without typing: by name, and the chosen company's products first.
    await createProduct(ctx, napa({ name: 'Zimax', name_bn: null, generic_name: 'Azithromycin' }));
    const browse = async (companyId?: string) =>
      (await browseProducts(db, { companyId })).map((r) => r.name);
    expect(await browse()).toEqual(['Napa', 'Zimax']); // by name, whoever makes it
    const beximco = await company('Zed Agency', 'fmcg');
    await createProduct(ctx, napa({ name: 'Ace', name_bn: null, company_id: beximco }));
    expect(await browse()).toEqual(['Ace', 'Napa', 'Zimax']);
    expect(await browse(square)).toEqual(['Napa', 'Ace', 'Zimax']);
    expect((await listCompanies(db, { group: 'medicine' }))[0]).toMatchObject({
      sr_names: 'সোহেল',
      sr_phones: '01712345678',
    });
  });
});

describe('customers', () => {
  it('records an old due and lists it under dues and VIP', async () => {
    const input = {
      name: 'করিম মিয়া',
      phone: '০১৭১২৩৪৫৬৭৮',
      village: 'উত্তরপাড়া',
      address: null,
      father_or_ref: null,
      credit_limit: 200000,
      note: null,
      is_vip: true,
    };
    await createCustomer(ctx, input, 50000);
    await createCustomer(ctx, { ...input, name: 'রহিম', phone: null, is_vip: false });
    expect((await listCustomers(db, { search: 'karim' })).map((c) => c.name)).toEqual([
      'করিম মিয়া',
    ]);
    expect((await listCustomers(db, { search: 'rohim' })).map((c) => c.name)).toEqual(['রহিম']);
    await expect(createCustomer(ctx, { ...input, phone: '123' })).rejects.toThrow('badPhone');

    expect(await listCustomers(db)).toHaveLength(2);
    const dues = await listCustomers(db, { view: 'dues' });
    expect(dues).toHaveLength(1);
    expect(dues[0]).toMatchObject({ name: 'করিম মিয়া', phone: '01712345678', balance: 50000 });
    expect((await listCustomers(db, { view: 'vip' })).map((c) => c.name)).toEqual(['করিম মিয়া']);
    expect((await listCustomers(db, { search: '01712' })).map((c) => c.name)).toEqual([
      'করিম মিয়া',
    ]);
    expect((await listCustomers(db, { due: 'has' })).map((c) => c.name)).toEqual(['করিম মিয়া']);
    expect((await listCustomers(db, { due: 'none' })).map((c) => c.name)).toEqual(['রহিম']);
    expect(await totalDue(db)).toBe(50000);
  });
});

describe('delete', () => {
  it('removes what nothing points at, hides what has history, and refuses what still holds value', async () => {
    const square = await createCompany(ctx, {
      name: 'Square',
      name_bn: null,
      kind: 'pharma',
      phone: null,
      address: null,
      note: null,
    });
    const sr = await createSr(ctx, square, {
      name: 'সোহেল',
      phone: null,
      phone2: null,
      visit_days: [],
      visit_note: null,
      note: null,
    });
    const unused = await createProduct(ctx, napa({ name: 'Unused', name_bn: null }));
    const stocked = await createProduct(ctx, napa({ company_id: square }));
    await addOpeningStock(ctx, {
      productId: stocked,
      batchNo: 'B1',
      expiryDate: '2027-12-31',
      qty: 30,
      mrpPerPack: 1200,
      purchasePricePerPack: 1020,
    });
    const flag = async (table: string, id: string) =>
      (
        await db.query<{ deleted: number; is_active: number }>(
          `SELECT deleted, is_active FROM ${table} WHERE id = ?`,
          [id],
        )
      )[0];

    // Never used: gone (soft delete). In stock: refused.
    expect(await deleteProduct(ctx, unused)).toBe('deleted');
    expect(await flag('products', unused)).toEqual({ deleted: 1, is_active: 1 });
    await expect(deleteProduct(ctx, stocked)).rejects.toThrow('deleteHasStock');
    // A company with an active product is refused too.
    await expect(deleteCompany(ctx, square)).rejects.toThrow('deleteHasProducts');

    // Stock brought to zero: the product has history, so it is hidden and stays readable.
    const batchId = (await listBatches(db, stocked))[0]!.batch_id;
    await adjustStock(ctx, { batchId, actualQty: 0, reason: 'count' });
    expect(await deleteProduct(ctx, stocked)).toBe('hidden');
    expect(await flag('products', stocked)).toEqual({ deleted: 0, is_active: 0 });
    expect((await getProduct(db, stocked))?.name).toBe('Napa');
    expect((await listProducts(db, { kind: 'medicine', today: TODAY })).map((r) => r.name)).toEqual(
      [],
    );

    // Now the company can go; its SR goes with it.
    expect(await deleteCompany(ctx, square)).toBe('hidden');
    expect(await flag('srs', sr)).toMatchObject({ deleted: 1 });
    expect(await listCompanies(db, { group: 'medicine' })).toEqual([]);

    // A customer who owes money is refused; one with no history is removed.
    const input = {
      name: 'করিম',
      phone: null,
      village: null,
      address: null,
      father_or_ref: null,
      credit_limit: 0,
      note: null,
      is_vip: false,
    };
    const owes = await createCustomer(ctx, input, 5000);
    const fresh = await createCustomer(ctx, { ...input, name: 'রহিম' });
    await expect(deleteCustomer(ctx, owes)).rejects.toThrow('deleteHasDue');
    expect(await deleteCustomer(ctx, fresh)).toBe('deleted');
    expect((await listCustomers(db, {})).map((c) => c.name)).toEqual(['করিম']);
    await expect(deleteCustomer(ctx, fresh)).rejects.toThrow('notFound');
  });
});

describe('demo data', () => {
  it('seeds a full shop and keeps list queries fast', async () => {
    const summary = await seedDemo(ctx, TODAY);
    expect(summary).toEqual({ companies: 12, srs: 12, products: 300, customers: 100 });

    const start = performance.now();
    const medicine = await listProducts(db, { kind: 'medicine', today: TODAY });
    const searched = await listProducts(db, { kind: 'medicine', today: TODAY, search: 'para' });
    const customers = await listCustomers(db, { view: 'dues' });
    const elapsed = performance.now() - start;

    expect(medicine).toHaveLength(275);
    expect(searched.length).toBeGreaterThan(0);
    expect(customers.length).toBeGreaterThan(10);
    expect(elapsed).toBeLessThan(100);
    for (const filter of ['low', 'out', 'expiring', 'expired'] as const) {
      const rows = await listProducts(db, { kind: 'medicine', today: TODAY, filter });
      expect(rows.length, filter).toBeGreaterThan(0);
    }
  });
});
