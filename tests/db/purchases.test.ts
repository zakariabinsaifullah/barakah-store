import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RepoCtx } from '@/db/repos/base';
import { cashFlow } from '@/db/repos/cashRepo';
import { createCompany, getCompany } from '@/db/repos/companiesRepo';
import { ensureDevice } from '@/db/repos/deviceRepo';
import { createProduct, getProduct, listBatches } from '@/db/repos/productsRepo';
import {
  addOpeningPayable,
  createPurchase,
  getOrderList,
  getPurchase,
  getSupplierStatement,
  listCompanyReturns,
  listPurchases,
  payCompany,
  type PurchaseLineInput,
  purchaseSummary,
  receiveFromCompany,
  returnPurchaseItems,
  returnToCompany,
  voidPurchase,
} from '@/db/repos/purchasesRepo';
import { createSale } from '@/db/repos/salesRepo';
import { suggestOrderQty } from '@/domain/order';
import { createTestDb, type NodeDb } from '../helpers/nodeDb';

const TODAY = '2026-11-26';
let db: NodeDb;
let ctx: RepoCtx;
let company: string;

beforeEach(async () => {
  db = createTestDb();
  ctx = (await ensureDevice(db, 'পিসি', () => new Date('2026-11-26T08:00:00Z'))).ctx;
  company = await createCompany(ctx, {
    name: 'Square',
    name_bn: null,
    kind: 'pharma',
    phone: null,
    address: null,
    note: null,
  });
});
afterEach(() => db.close());

const product = (name: string, reorder = 0) =>
  createProduct(ctx, {
    kind: 'medicine',
    name,
    name_bn: null,
    company_id: company,
    generic_name: null,
    strength: null,
    dosage_form: 'tablet',
    category: null,
    base_unit: 'pcs',
    pack_unit: 'strip',
    units_per_pack: 10,
    mrp_per_pack: 1200,
    purchase_price_per_pack: 1000,
    reorder_level: reorder,
    track_expiry: true,
    allow_loose_sale: true,
    rx_required: false,
    rack: null,
    barcode: null,
    note: null,
  });
const line = (productId: string, over: Partial<PurchaseLineInput> = {}): PurchaseLineInput => ({
  productId,
  batchNo: 'B1',
  expiryDate: '2028-01-31',
  qty: 100,
  freeQty: 0,
  costPerPack: 1000,
  mrpPerPack: 1200,
  ...over,
});
const payable = async () => (await getCompany(db, company))!.balance;
const stock = async (id: string) => (await getProduct(db, id))!.stock_qty;

describe('purchases', () => {
  it('adds stock, batches and payable; free units cost nothing; prices update when asked', async () => {
    const a = await product('A');
    const b = await product('B');
    const id = await createPurchase(ctx, {
      companyId: company,
      srId: null,
      supplierInvoiceNo: 'SQ-77',
      lines: [
        line(a, { qty: 100, freeQty: 10 }), // 10 strips + 1 free
        line(b, { qty: 50, costPerPack: 2000, mrpPerPack: 2500, batchNo: 'B9' }),
      ],
      discount: 1000,
      paid: 5000,
      updatePrices: true,
    });
    // 10 × ৳10 + 5 × ৳20 = ৳200; − ৳10 = ৳190; paid ৳50 → due ৳140
    expect((await getPurchase(db, id))!.purchase).toMatchObject({
      subtotal: 20000,
      discount: 1000,
      total: 19000,
      paid: 5000,
      due: 14000,
      supplier_invoice_no: 'SQ-77',
      item_count: 2,
    });
    expect(await stock(a)).toBe(110);
    expect(await stock(b)).toBe(50);
    expect(await payable()).toBe(14000);
    expect(await getProduct(db, b)).toMatchObject({
      mrp_per_pack: 2500,
      purchase_price_per_pack: 2000,
    });
    expect((await listBatches(db, b))[0]).toMatchObject({
      batch_no: 'B9',
      mrp_per_pack: 2500,
      qty: 50,
    });

    // The same batch bought again is added to the same batch row.
    await createPurchase(ctx, {
      companyId: company,
      srId: null,
      supplierInvoiceNo: null,
      lines: [line(a)],
      discount: 0,
      paid: 10000,
      updatePrices: false,
    });
    expect((await listBatches(db, a)).map((x) => x.qty)).toEqual([210]);
    expect(await payable()).toBe(14000); // fully paid: no new due

    await expect(
      createPurchase(ctx, {
        companyId: company,
        srId: null,
        supplierInvoiceNo: null,
        lines: [line(a, { expiryDate: null })],
        discount: 0,
        paid: 0,
        updatePrices: false,
      }),
    ).rejects.toThrow('expiryRequired');
  });

  it('keeps a new price in its own batch, even with the same batch number and expiry', async () => {
    const p = await product('Napa');
    const buy = (over: Partial<PurchaseLineInput>) =>
      createPurchase(ctx, {
        companyId: company,
        srId: null,
        supplierInvoiceNo: null,
        lines: [line(p, over)],
        discount: 0,
        paid: 0,
        updatePrices: false,
      });
    // Typed wrong (৳1.20 instead of ৳12), voided, then entered again correctly.
    await voidPurchase(ctx, await buy({ costPerPack: 100, mrpPerPack: 120 }));
    await buy({});
    await buy({}); // the same price again joins the same batch
    const withStock = (await listBatches(db, p)).filter((b) => b.qty > 0);
    expect(withStock).toHaveLength(1);
    expect(withStock[0]).toMatchObject({ qty: 200, mrp_per_pack: 1200 });
    const sold = await createSale(
      ctx,
      'A',
      {
        customerId: null,
        lines: [{ productId: p, qty: 10 }],
        discount: 0,
        paid: 1200,
        paymentMethod: 'cash',
        roundToTaka: true,
      },
      TODAY,
    );
    expect(sold.total).toBe(1200);
  });

  it('can be voided until something from it is sold', async () => {
    const a = await product('A');
    const buy = () =>
      createPurchase(ctx, {
        companyId: company,
        srId: null,
        supplierInvoiceNo: null,
        lines: [line(a)],
        discount: 0,
        paid: 2000,
        updatePrices: false,
      });
    const first = await buy();
    expect([await stock(a), await payable()]).toEqual([100, 8000]);
    await voidPurchase(ctx, first);
    expect([await stock(a), await payable()]).toEqual([0, 0]);
    await expect(voidPurchase(ctx, first)).rejects.toThrow('alreadyVoid');

    const second = await buy();
    await createSale(
      ctx,
      'A',
      {
        customerId: null,
        lines: [{ productId: a, qty: 5 }],
        discount: 0,
        paid: 100000,
        paymentMethod: 'cash',
        roundToTaka: true,
      },
      TODAY,
    );
    await expect(voidPurchase(ctx, second)).rejects.toThrow('purchaseUsed');
    expect([await stock(a), await payable()]).toEqual([95, 8000]);
  });

  it('sends some items of a purchase back and adjusts the invoice', async () => {
    const a = await product('A');
    const b = await product('B');
    // 10 strips of A (৳100) + 10 strips of B at ৳20 (৳200) = ৳300, − ৳30 discount = ৳270.
    const id = await createPurchase(ctx, {
      companyId: company,
      srId: null,
      supplierInvoiceNo: 'M7',
      lines: [line(a), line(b, { costPerPack: 2000, mrpPerPack: 2500, batchNo: 'B9' })],
      discount: 3000,
      paid: 20000, // not enough cash for all of it: ৳70 stays due
      updatePrices: false,
    });
    expect(await payable()).toBe(7000);
    const items = (await getPurchase(db, id))!.items;
    const itemB = items.find((i) => i.product_id === b)!;

    await expect(
      returnPurchaseItems(ctx, id, [{ purchaseItemId: itemB.id, qty: 101 }], 'auto'),
    ).rejects.toThrow('returnTooMuch');
    // 5 strips of B go back: ৳100 × (270/300) = ৳90. ৳70 clears the due, ৳20 comes back in cash.
    expect(
      await returnPurchaseItems(ctx, id, [{ purchaseItemId: itemB.id, qty: 50 }], 'auto'),
    ).toBe(9000);
    expect(await stock(b)).toBe(50);
    expect(await payable()).toBe(0);
    expect((await getPurchase(db, id))!.items.find((i) => i.product_id === b)!.returned_qty).toBe(
      50,
    );
    expect(
      (await getSupplierStatement(db, company)).map((r) => [r.entry_type, r.amount, r.balance]),
    ).toEqual([
      ['purchase_due', 7000, 7000],
      ['return_credit', -9000, -2000],
      ['payment', 2000, 0], // the ৳20 the company handed back
    ]);
    const cash = await cashFlow(db, TODAY, TODAY);
    expect(cash.paidToCompanies).toBe(18000); // paid ৳200, got ৳20 back

    // The other choice: the extra stays as money the company owes, and is collected later.
    const itemA = items.find((i) => i.product_id === a)!;
    expect(
      await returnPurchaseItems(ctx, id, [{ purchaseItemId: itemA.id, qty: 100 }], 'payable'),
    ).toBe(9000);
    expect(await payable()).toBe(-9000); // the company owes the shop ৳90
    expect((await cashFlow(db, TODAY, TODAY)).paidToCompanies).toBe(18000); // no cash moved
    await receiveFromCompany(ctx, { companyId: company, amount: 4000, method: 'cash' });
    expect(await payable()).toBe(-5000);
    expect((await cashFlow(db, TODAY, TODAY)).paidToCompanies).toBe(14000);
    // A new purchase on credit simply uses up what the company owes.
    await createPurchase(ctx, {
      companyId: company,
      srId: null,
      supplierInvoiceNo: null,
      lines: [line(a, { batchNo: 'B2' })],
      discount: 0,
      paid: 0,
      updatePrices: false,
    });
    expect(await payable()).toBe(5000);

    // What was sold cannot be sent back, and a purchase with returns cannot be voided.
    await createSale(
      ctx,
      'A',
      {
        customerId: null,
        lines: [{ productId: b, qty: 45 }],
        discount: 0,
        paid: 100000,
        paymentMethod: 'cash',
        roundToTaka: true,
      },
      TODAY,
    );
    await expect(
      returnPurchaseItems(ctx, id, [{ purchaseItemId: itemB.id, qty: 10 }], 'auto'),
    ).rejects.toThrow('insufficientStock');
    await expect(voidPurchase(ctx, id)).rejects.toThrow('hasReturns');
  });

  it('tracks payments, old payable and returns to the company', async () => {
    const a = await product('A');
    await addOpeningPayable(ctx, company, 30000);
    await createPurchase(ctx, {
      companyId: company,
      srId: null,
      supplierInvoiceNo: 'M1',
      lines: [line(a)],
      discount: 0,
      paid: 0,
      updatePrices: false,
    });
    await payCompany(ctx, { companyId: company, amount: 15000, method: 'cash' });
    await expect(
      payCompany(ctx, { companyId: company, amount: 0, method: 'cash' }),
    ).rejects.toThrow('badAmount');

    const batchId = (await listBatches(db, a))[0]!.batch_id;
    await expect(returnToCompany(ctx, { batchId, qty: 101 })).rejects.toThrow('insufficientStock');
    expect(await returnToCompany(ctx, { batchId, qty: 25 })).toBe(2500); // 2.5 strips × ৳10
    expect(await stock(a)).toBe(75);

    const statement = await getSupplierStatement(db, company);
    expect(
      statement.map((r) => [r.entry_type, r.amount, r.balance, r.supplier_invoice_no]),
    ).toEqual([
      ['opening', 30000, 30000, null],
      ['purchase_due', 10000, 40000, 'M1'],
      ['payment', -15000, 25000, null],
      ['return_credit', -2500, 22500, null],
    ]);
    expect(await payable()).toBe(22500);
  });

  it('filters the purchase list by medicine or variety company', async () => {
    const unilever = await createCompany(ctx, {
      name: 'Unilever',
      name_bn: null,
      kind: 'fmcg',
      phone: null,
      address: null,
      note: null,
    });
    const a = await product('A');
    const buy = (companyId: string) =>
      createPurchase(ctx, {
        companyId,
        srId: null,
        supplierInvoiceNo: null,
        lines: [line(a)],
        discount: 0,
        paid: 0,
        updatePrices: false,
      });
    await buy(company);
    await buy(unilever);
    const names = async (group?: 'medicine' | 'variety') =>
      (await listPurchases(db, { group })).map((p) => p.company_name).sort();
    expect(await names()).toEqual(['Square', 'Unilever']);
    expect(await names('medicine')).toEqual(['Square']);
    expect(await names('variety')).toEqual(['Unilever']);
  });

  it('adds up the buying cost of a period, net of returns and without voided purchases', async () => {
    const a = await product('A');
    const buy = (paid: number) =>
      createPurchase(ctx, {
        companyId: company,
        srId: null,
        supplierInvoiceNo: null,
        lines: [line(a)],
        discount: 0,
        paid,
        updatePrices: false,
      });
    const first = await buy(10000); // ৳100, all paid
    await buy(4000); // ৳100, ৳60 due
    const voided = await buy(0);
    await voidPurchase(ctx, voided);
    const item = (await getPurchase(db, first))!.items[0]!;
    await returnPurchaseItems(ctx, first, [{ purchaseItemId: item.id, qty: 30 }], 'payable'); // ৳30 back

    expect(await purchaseSummary(db, { from: TODAY, to: TODAY })).toEqual({
      count: 2,
      total: 20000,
      returned: 3000,
      net: 17000,
      paid: 14000,
      due: 6000,
    });
    expect((await purchaseSummary(db, { from: '2026-11-27' })).count).toBe(0);
    expect((await purchaseSummary(db, { group: 'variety' })).net).toBe(0);
    expect((await purchaseSummary(db, {})).net).toBe(17000);
  });

  it('lists everything returned to companies, with reason and value', async () => {
    const a = await product('A');
    const id = await createPurchase(ctx, {
      companyId: company,
      srId: null,
      supplierInvoiceNo: 'M9',
      lines: [line(a)],
      discount: 1000, // ৳100 − ৳10 = ৳90
      paid: 9000,
      updatePrices: false,
    });
    const item = (await getPurchase(db, id))!.items[0]!;
    // Paid in full, then some expired and went back from the memo…
    await returnPurchaseItems(
      ctx,
      id,
      [{ purchaseItemId: item.id, qty: 20 }],
      'payable',
      'expired',
    );
    // …and some damaged stock went back straight from the shelf.
    const batchId = (await listBatches(db, a))[0]!.batch_id;
    await returnToCompany(ctx, { batchId, qty: 10, reason: 'damaged', note: 'ভাঙা' });
    // A voided purchase is not a return.
    const other = await createPurchase(ctx, {
      companyId: company,
      srId: null,
      supplierInvoiceNo: null,
      lines: [line(a, { batchNo: 'X' })],
      discount: 0,
      paid: 0,
      updatePrices: false,
    });
    await voidPurchase(ctx, other);

    const rows = await listCompanyReturns(db, { from: TODAY, to: TODAY });
    expect(
      rows
        .map((r) => [r.reason, r.note, r.qty, r.value, r.company_name, r.supplier_invoice_no])
        .sort(),
    ).toEqual([
      ['damaged', 'ভাঙা', 10, 1000, 'Square', null], // 1 strip at ৳10 cost
      ['expired', null, 20, 1800, 'Square', 'M9'], // 2 strips, with the discount share
    ]);
    expect(await payable()).toBe(-2800); // the company owes the shop for both
    expect(await listCompanyReturns(db, { kind: 'variety' })).toEqual([]);
    expect(await listCompanyReturns(db, { search: 'square' })).toHaveLength(2);
    expect(await listCompanyReturns(db, { from: '2026-11-27' })).toEqual([]);
  });

  it('builds the SR order list from low and out-of-stock products', async () => {
    expect(suggestOrderQty(0, 50, 10)).toBe(100); // empty → twice the reorder level
    expect(suggestOrderQty(30, 50, 10)).toBe(70);
    expect(suggestOrderQty(33, 50, 10)).toBe(70); // 67 rounded up to whole strips
    expect(suggestOrderQty(0, 0, 10)).toBe(10); // no level set → at least one pack
    expect(suggestOrderQty(51, 50, 10)).toBe(0);
    expect(suggestOrderQty(5, 0, 10)).toBe(0); // in stock and no level → not on the list

    const low = await product('Low', 50);
    await product('Out', 50);
    const fine = await product('Fine', 50);
    await product('NoLevel');
    const buy = (id: string, qty: number) =>
      createPurchase(ctx, {
        companyId: company,
        srId: null,
        supplierInvoiceNo: null,
        lines: [line(id, { qty })],
        discount: 0,
        paid: 1000000,
        updatePrices: false,
      });
    await buy(low, 30);
    await buy(fine, 200);

    const list = await getOrderList(db, company);
    expect(list.map((r) => [r.name, r.stock_qty, r.suggested_qty])).toEqual([
      ['Low', 30, 70],
      ['NoLevel', 0, 10],
      ['Out', 0, 100],
    ]);
  });
});
