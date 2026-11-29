import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RepoCtx } from '@/db/repos/base';
import { addCashEntry, getDayCash, removeCashEntry, setOpeningCash } from '@/db/repos/cashRepo';
import { createCompany } from '@/db/repos/companiesRepo';
import { createCustomer, listCustomers } from '@/db/repos/customersRepo';
import { ensureDevice } from '@/db/repos/deviceRepo';
import { importCustomers, importProducts, missingCompanies } from '@/db/repos/importRepo';
import { receivePayment } from '@/db/repos/ledgerRepo';
import {
  addOpeningStock,
  applyStockCount,
  createProduct,
  getProduct,
  listCountSheet,
  listProducts,
} from '@/db/repos/productsRepo';
import { createPurchase, payCompany } from '@/db/repos/purchasesRepo';
import { profitLoss, stockReport } from '@/db/repos/reportsRepo';
import { createSale, getSale, returnSaleItems, voidSale } from '@/db/repos/salesRepo';
import { parseCsv, toCsv } from '@/domain/csv';
import { parseCustomerRows, parseProductRows } from '@/domain/importRows';
import { createTestDb, type NodeDb } from '../helpers/nodeDb';

const TODAY = '2026-11-26';
let db: NodeDb;
let ctx: RepoCtx;
/** Moves the clock: every write after this is stamped on that day. */
let now = new Date('2026-11-26T08:00:00Z');

beforeEach(async () => {
  db = createTestDb();
  now = new Date('2026-11-26T08:00:00Z');
  ctx = (await ensureDevice(db, 'পিসি', () => now)).ctx;
});
afterEach(() => db.close());

async function product(name = 'P') {
  const id = await createProduct(ctx, {
    kind: 'medicine',
    name,
    name_bn: null,
    company_id: null,
    generic_name: null,
    strength: null,
    dosage_form: 'tablet',
    category: null,
    base_unit: 'pcs',
    pack_unit: 'strip',
    units_per_pack: 10,
    mrp_per_pack: 1200,
    purchase_price_per_pack: 1000,
    reorder_level: 0,
    track_expiry: true,
    allow_loose_sale: true,
    rx_required: false,
    rack: 'তাক ১',
    barcode: null,
    note: null,
  });
  await addOpeningStock(ctx, {
    productId: id,
    batchNo: 'B1',
    expiryDate: '2028-01-31',
    qty: 1000,
    purchasePricePerPack: 1000,
    mrpPerPack: 1200,
  });
  return id;
}
const sell = (
  p: string,
  qty: number,
  paid: number,
  customerId: string | null = null,
  method: 'cash' | 'bkash' = 'cash',
) =>
  createSale(
    ctx,
    'A',
    {
      customerId,
      lines: [{ productId: p, qty }],
      discount: 0,
      paid,
      paymentMethod: method,
      roundToTaka: true,
    },
    TODAY,
  );
const customer = () =>
  createCustomer(ctx, {
    name: 'করিম',
    phone: null,
    village: null,
    address: null,
    father_or_ref: null,
    credit_limit: null,
    note: null,
    is_vip: false,
  });

describe('cash book', () => {
  it("counts a day's cash and carries the closing cash to the next morning", async () => {
    const p = await product();
    const c = await customer();
    const company = await createCompany(ctx, {
      name: 'Square',
      name_bn: null,
      kind: 'pharma',
      phone: null,
      address: null,
      note: null,
    });
    await setOpeningCash(db, TODAY, 100000); // ৳1,000 in the drawer this morning

    await sell(p, 100, 12000); // cash sale ৳120
    await sell(p, 50, 6000, null, 'bkash'); // bKash: not in the drawer
    await sell(p, 100, 2000, c); // ৳20 cash, ৳100 due
    const voided = await sell(p, 10, 1200);
    await voidSale(ctx, voided.id, 'ভুল'); // ৳12 in, ৳12 handed back
    await receivePayment(ctx, { customerId: c, amount: 5000, method: 'cash' }, TODAY);
    await receivePayment(ctx, { customerId: c, amount: 1000, method: 'bkash' }, TODAY);
    await addCashEntry(ctx, { type: 'income', category: 'অন্যান্য', amount: 3000 });
    await addCashEntry(ctx, { type: 'expense', category: 'বিদ্যুৎ বিল', amount: 8000 });
    const mistake = await addCashEntry(ctx, { type: 'expense', category: 'ভুল', amount: 99900 });
    await removeCashEntry(ctx, mistake);
    await addCashEntry(ctx, { type: 'owner_withdraw', category: 'মালিক', amount: 10000 });
    await addCashEntry(ctx, { type: 'owner_deposit', category: 'মালিক', amount: 4000 });
    await createPurchase(ctx, {
      companyId: company,
      srId: null,
      supplierInvoiceNo: null,
      lines: [
        {
          productId: p,
          batchNo: 'B2',
          expiryDate: '2028-06-30',
          qty: 100,
          freeQty: 0,
          costPerPack: 1000,
          mrpPerPack: 1200,
        },
      ],
      discount: 0,
      paid: 6000,
      updatePrices: false,
    });
    await payCompany(ctx, { companyId: company, amount: 2000, method: 'cash' });

    const day = await getDayCash(db, TODAY);
    expect(day.flow).toEqual({
      cashSales: 15200,
      dueCollected: 5000,
      income: 3000,
      ownerDeposit: 4000,
      paidToCompanies: 8000,
      expenses: 8000,
      ownerWithdraw: 10000,
      refunds: 1200,
      fromMfs: 0,
      toMfs: 0,
      rechargeIn: 0,
      rechargeOut: 0,
    });
    // 1000 + 140 + 50 + 30 + 40 − 80 − 80 − 100 = ৳1,000
    expect(day).toMatchObject({ opening: 100000, closing: 100000 });

    now = new Date('2026-11-27T08:00:00Z');
    await addCashEntry(ctx, { type: 'expense', category: 'চা-নাস্তা', amount: 500 });
    expect(await getDayCash(db, '2026-11-27')).toMatchObject({ opening: 100000, closing: 99500 });
    await expect(
      addCashEntry(ctx, { type: 'expense', category: ' ', amount: 500 }),
    ).rejects.toThrow('required');
  });
});

describe('profit and loss', () => {
  it('matches a hand-calculated example, with a return and expenses', async () => {
    const p = await product();
    const c = await customer();
    // 100 tablets at ৳1.20 = ৳120 (cost ৳100); 40 tablets with ৳8 off = ৳40 (cost ৳40)
    await sell(p, 100, 12000);
    const second = await createSale(
      ctx,
      'A',
      {
        customerId: c,
        lines: [{ productId: p, qty: 40 }],
        discount: 800,
        paid: 4000,
        paymentMethod: 'cash',
        roundToTaka: true,
      },
      TODAY,
    );
    const item = (await getSale(db, second.id))!.items[0]!;
    await returnSaleItems(ctx, second.id, [{ saleItemId: item.id, qty: 10 }], 'cash'); // ৳10 back, cost ৳10
    await addCashEntry(ctx, { type: 'expense', category: 'দোকান ভাড়া', amount: 2000 });
    await addCashEntry(ctx, { type: 'expense', category: 'চা-নাস্তা', amount: 500 });
    await addCashEntry(ctx, { type: 'income', category: 'অন্যান্য', amount: 1000 });
    await addCashEntry(ctx, { type: 'owner_withdraw', category: 'মালিক', amount: 5000 }); // not an expense

    const pl = await profitLoss(db, { from: TODAY, to: TODAY });
    expect(pl).toEqual({
      sales: 16000,
      returns: 1000,
      cost: 13000, // 10000 + 4000 − 1000
      grossProfit: 2000, // 16000 − 1000 − 13000
      otherIncome: 1000,
      expenses: [
        { category: 'দোকান ভাড়া', amount: 2000 },
        { category: 'চা-নাস্তা', amount: 500 },
      ],
      totalExpenses: 2500,
      netProfit: 500,
    });
    expect((await profitLoss(db, { from: '2026-11-27', to: '2026-11-30' })).sales).toBe(0);
    // Stock value: 1000 − 100 − 40 + 10 = 870 tablets = 87 strips at ৳10 cost / ৳12 MRP
    expect((await stockReport(db))[0]).toMatchObject({
      qty: 870,
      costValue: 87000,
      mrpValue: 104400,
    });
  });
});

describe('CSV import', () => {
  it('reads English and Bangla headers and reports every bad line', async () => {
    const csv = toCsv([
      [
        'ধরন',
        'name',
        'কোম্পানি',
        'generic',
        'strength',
        'form',
        'প্যাক',
        'units_per_pack',
        'এমআরপি',
        'cost',
        'ব্যাচ',
        'expiry (MM/YYYY or YYYY-MM-DD)',
        'opening_qty_packs',
        'opening_qty_loose',
        'হাবিজাবি',
      ],
      [
        'মেডিসিন',
        'Napa',
        'Beximco',
        'Paracetamol',
        '500 mg',
        'ট্যাবলেট',
        'পাতা',
        '১০',
        '১২',
        '10.20',
        'B1',
        '০৮/২০২৭',
        '20',
        '5',
        '',
      ],
      ['variety', 'Lux, "Soap"', 'Unilever', '', '', '', '', '', '60', '', '', '', '24', '', ''],
      ['medicine', 'NoExpiry', '', '', '', 'tablet', 'strip', '10', '12', '', '', '', '5', '', ''],
      ['medicine', '', '', '', '', '', '', '', 'abc', '', '', '13/2027', '', '', ''],
      ['fruit', 'Mango', '', '', '', '', '', '', '10', '', '', '', '', '', ''],
    ]);
    const parsed = parseProductRows(parseCsv(csv));
    expect(parsed.total).toBe(5);
    expect(parsed.unknownHeaders).toEqual(['হাবিজাবি']);
    expect(parsed.rows.map((r) => r.name)).toEqual(['Napa', 'Lux, "Soap"']);
    expect(parsed.rows[0]).toMatchObject({
      kind: 'medicine',
      dosage_form: 'tablet',
      pack_unit: 'strip',
      units_per_pack: 10,
      mrp_per_pack: 1200,
      purchase_price_per_pack: 1020,
      expiry: '2027-08-31',
      opening_qty: 205,
    });
    expect(parsed.rows[1]).toMatchObject({
      kind: 'variety',
      pack_unit: null,
      units_per_pack: 1,
      opening_qty: 24,
    });
    expect(parsed.errors.map((e) => `${e.line}:${e.column}:${e.key}`).sort()).toEqual([
      '4:expiry:expiryRequired',
      '5:expiry:expiry',
      '5:mrp_per_pack:amount',
      '5:name:required',
      '6:kind:kind',
    ]);

    expect(await missingCompanies(ctx, parsed.rows)).toEqual(['Beximco', 'Unilever']);
    const result = await importProducts(ctx, parsed.rows);
    expect(result).toMatchObject({
      created: 2,
      duplicates: [],
      companiesCreated: ['Beximco', 'Unilever'],
    });
    const [napa] = await listProducts(db, { kind: 'medicine', today: TODAY });
    expect(napa).toMatchObject({
      name: 'Napa',
      company_name: 'Beximco',
      stock_qty: 205,
      nearest_expiry: '2027-08-31',
    });
    // Importing the same file again adds nothing.
    expect(await importProducts(ctx, parsed.rows)).toMatchObject({
      created: 0,
      duplicates: [2, 3],
      companiesCreated: [],
    });
  });

  it('imports customers with their old due', async () => {
    const parsed = parseCustomerRows(
      parseCsv(
        'নাম,মোবাইল,গ্রাম,বাকির সীমা,আগের বাকি\nকরিম,০১৭১২৩৪৫৬৭৮,উত্তরপাড়া,2000,500\nরহিম,,,,\nখারাপ,12345,,,\n,01712345679,,,\n',
      ),
    );
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.errors.map((e) => `${e.line}:${e.key}`)).toEqual(['4:phone', '5:required']);
    expect(await importCustomers(ctx, parsed.rows)).toBe(2);
    const dues = await listCustomers(db, { view: 'dues' });
    expect(dues).toHaveLength(1);
    expect(dues[0]).toMatchObject({
      name: 'করিম',
      phone: '01712345678',
      credit_limit: 200000,
      balance: 50000,
    });
  });

  it('imports 2,000 products well inside 30 seconds', async () => {
    const header = [
      'kind',
      'name',
      'company',
      'strength',
      'dosage_form',
      'pack_unit',
      'units_per_pack',
      'mrp_per_pack',
      'batch_no',
      'expiry',
      'opening_qty_packs',
    ];
    const lines = Array.from({ length: 2000 }, (_, i) => [
      'medicine',
      `Product ${i}`,
      `Company ${i % 20}`,
      '500 mg',
      'tablet',
      'strip',
      '10',
      '12',
      `B${i}`,
      '08/2027',
      '5',
    ]);
    const start = performance.now();
    const parsed = parseProductRows(parseCsv(toCsv([header, ...lines])));
    const result = await importProducts(ctx, parsed.rows);
    expect(result.created).toBe(2000);
    expect(result.companiesCreated).toHaveLength(20);
    expect(performance.now() - start).toBeLessThan(30_000);
  });
});

describe('stock count', () => {
  it('writes one adjustment per batch that differs, all at once', async () => {
    const a = await product('A');
    const b = await product('B');
    const sheet = await listCountSheet(db, { rack: 'তাক ১' });
    expect(sheet.map((r) => [r.name, r.qty])).toEqual([
      ['A', 1000],
      ['B', 1000],
    ]);
    const idOf = (name: string) => sheet.find((r) => r.name === name)!.batch_id;
    expect(
      await applyStockCount(ctx, [
        { batchId: idOf('A'), actualQty: 990 },
        { batchId: idOf('B'), actualQty: 1000 },
      ]),
    ).toBe(1);
    expect((await getProduct(db, a))!.stock_qty).toBe(990);
    expect((await getProduct(db, b))!.stock_qty).toBe(1000);
    // One bad number undoes the whole count.
    await expect(
      applyStockCount(ctx, [
        { batchId: idOf('A'), actualQty: 500 },
        { batchId: idOf('B'), actualQty: -1 },
      ]),
    ).rejects.toThrow('badQty');
    expect((await getProduct(db, a))!.stock_qty).toBe(990);
  });
});
