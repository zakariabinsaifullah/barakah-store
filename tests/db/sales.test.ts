import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RepoCtx } from '@/db/repos/base';
import { createCustomer, getCustomer } from '@/db/repos/customersRepo';
import { ensureDevice } from '@/db/repos/deviceRepo';
import { getStatement, listPromises, receivePayment, setPromise } from '@/db/repos/ledgerRepo';
import { addOpeningStock, createProduct, getProduct, listBatches } from '@/db/repos/productsRepo';
import {
  createSale,
  getSale,
  repairInvoiceCounter,
  returnSaleItems,
  type SaleInput,
  splitRefund,
  voidSale,
} from '@/db/repos/salesRepo';
import { computeTotals, parseDiscount } from '@/domain/cart';
import { planLine, type StockBatch } from '@/domain/fefo';
import { createTestDb, type NodeDb } from '../helpers/nodeDb';

const TODAY = '2026-11-26';
let db: NodeDb;
let ctx: RepoCtx;
let customerId: string;

beforeEach(async () => {
  db = createTestDb();
  ctx = (await ensureDevice(db, 'পিসি', () => new Date('2026-11-26T08:00:00Z'))).ctx;
  customerId = await createCustomer(ctx, {
    name: 'করিম',
    phone: null,
    village: null,
    address: null,
    father_or_ref: null,
    credit_limit: null,
    note: null,
    is_vip: false,
  });
});
afterEach(() => db.close());

/** A product sold in strips of 10 at ৳12 a strip, with the given batches. */
async function product(name: string, batches: [batchNo: string, expiry: string, qty: number][]) {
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
    rack: null,
    barcode: null,
    note: null,
  });
  for (const [batchNo, expiryDate, qty] of batches) {
    await addOpeningStock(ctx, {
      productId: id,
      batchNo,
      expiryDate,
      qty,
      purchasePricePerPack: 1000,
      mrpPerPack: 1200,
    });
  }
  return id;
}

const sale = (over: Partial<SaleInput>): SaleInput => ({
  customerId: null,
  lines: [],
  discount: 0,
  paid: 0,
  paymentMethod: 'cash',
  roundToTaka: true,
  ...over,
});
const stockOf = async (id: string) => (await getProduct(db, id))!.stock_qty;

describe('FEFO planning', () => {
  const b = (
    id: string,
    expiry: string | null,
    qty: number,
    received = '2026-01-01',
  ): StockBatch => ({
    batch_id: id,
    expiry_date: expiry,
    received_at: received,
    qty,
    units_per_pack: 10,
    mrp_per_pack: 1200,
    purchase_price_per_pack: 1000,
  });
  const ids = (plan: ReturnType<typeof planLine>) =>
    plan.splits.map((s) => [s.batch.batch_id, s.qty]);

  it('takes the earliest expiry first, no-expiry last, and never an expired batch', () => {
    const batches = [
      b('none', null, 50),
      b('late', '2027-12-31', 50),
      b('soon', '2026-12-31', 20),
      b('expired', '2026-10-31', 100),
      b('empty', '2026-11-30', 0),
    ];
    expect(ids(planLine(batches, 30, TODAY))).toEqual([
      ['soon', 20],
      ['late', 10],
    ]);
    expect(ids(planLine(batches, 100, TODAY))).toEqual([
      ['soon', 20],
      ['late', 50],
      ['none', 30],
    ]);
    // More than the usable stock: the extra goes on the last batch and is reported.
    const over = planLine(batches, 130, TODAY);
    expect(over.shortfall).toBe(10);
    expect(ids(over)).toEqual([
      ['soon', 20],
      ['late', 50],
      ['none', 60],
    ]);
  });

  it('reports expired-only and no-batch, and respects a hand-picked batch', () => {
    const expired = [b('x', '2026-10-31', 40)];
    expect(planLine(expired, 5, TODAY).error).toBe('expiredOnly');
    expect(planLine([], 5, TODAY).error).toBe('noBatch');
    expect(ids(planLine(expired, 5, TODAY, { allowExpired: true }))).toEqual([['x', 5]]);
    // Expires today = still sellable today.
    expect(planLine([b('t', TODAY, 5)], 5, TODAY).error).toBeNull();
    const picked = planLine([b('a', '2027-01-31', 3), b('z', '2028-01-31', 50)], 8, TODAY, {
      batchId: 'z',
    });
    expect(ids(picked)).toEqual([['z', 8]]);
    expect(planLine([b('a', '2027-01-31', 3)], 8, TODAY, { batchId: 'a' }).shortfall).toBe(5);
  });
});

describe('sale totals', () => {
  it('parses taka and percent discounts and rounds to whole taka', () => {
    expect(parseDiscount('', 10000)).toBe(0);
    expect(parseDiscount('৫০', 10000)).toBe(5000);
    expect(parseDiscount('5%', 10000)).toBe(500);
    expect(parseDiscount('২.৫%', 10000)).toBe(250);
    expect(parseDiscount('500', 10000)).toBe(10000); // never more than the bill
    expect(parseDiscount('abc', 10000)).toBeNull();
    expect(parseDiscount('150%', 10000)).toBeNull();
    expect(computeTotals(12360, 0, true)).toEqual({
      subtotal: 12360,
      discount: 0,
      roundOff: 40,
      total: 12400,
    });
    expect(computeTotals(12360, 1000, false)).toEqual({
      subtotal: 12360,
      discount: 1000,
      roundOff: 0,
      total: 11360,
    });
  });
});

describe('sales', () => {
  it('saves a 5-item sale, then voiding it restores stock and due', async () => {
    const a = await product('A', [
      ['A1', '2026-12-31', 15],
      ['A2', '2027-06-30', 100],
    ]);
    const others = await Promise.all(
      ['B', 'C', 'D', 'E'].map((n) => product(n, [[`${n}1`, '2027-06-30', 100]])),
    );
    const [b, c, d, e] = others as [string, string, string, string];

    const result = await createSale(
      ctx,
      'A',
      sale({
        customerId,
        lines: [
          { productId: a, qty: 20 }, // split: 15 from A1 + 5 from A2
          { productId: b, qty: 3 }, // loose tablets: 3 × ৳1.20 = ৳3.60
          { productId: c, qty: 10 },
          { productId: d, qty: 30, lineDiscount: 600 },
          { productId: e, qty: 10 },
        ],
        discount: 1000,
        paid: 5000,
        promiseDate: '2026-11-30',
      }),
      TODAY,
    );
    // 2400 + 360 + 1200 + (3600 − 600) + 1200 = 8160; − 1000 = 7160 → rounded to 7200
    expect(result).toMatchObject({ invoiceNo: 'A-000001', total: 7200, due: 2200 });

    const detail = (await getSale(db, result.id))!;
    expect(detail.sale).toMatchObject({
      subtotal: 8160,
      discount: 1000,
      round_off: 40,
      total: 7200,
      paid: 5000,
      due: 2200,
      status: 'completed',
      customer_name: 'করিম',
    });
    expect(detail.items).toHaveLength(6); // the split line became two items
    expect(detail.items.filter((i) => i.product_id === a).map((i) => [i.batch_no, i.qty])).toEqual([
      ['A1', 15],
      ['A2', 5],
    ]);
    expect(detail.items.reduce((s, i) => s + i.line_total, 0)).toBe(8160);
    expect(detail.items.find((i) => i.product_id === b)).toMatchObject({
      line_total: 360,
      cost_total: 300,
    });

    expect(await stockOf(a)).toBe(95);
    expect(await stockOf(b)).toBe(97);
    expect((await listBatches(db, a)).map((x) => x.qty)).toEqual([0, 95]);
    expect((await getCustomer(db, customerId))!.balance).toBe(2200);
    expect((await listPromises(db, customerId))[0]).toMatchObject({
      promised_date: '2026-11-30',
      amount: 2200,
      status: 'pending',
    });

    await voidSale(ctx, result.id, 'ভুল হয়েছে');
    expect((await getSale(db, result.id))!.sale).toMatchObject({
      status: 'void',
      void_reason: 'ভুল হয়েছে',
    });
    expect(await stockOf(a)).toBe(115);
    expect(await stockOf(b)).toBe(100);
    expect((await listBatches(db, a)).map((x) => x.qty)).toEqual([15, 100]);
    expect((await getCustomer(db, customerId))!.balance).toBe(0);
    await expect(voidSale(ctx, result.id, '')).rejects.toThrow('alreadyVoid');
    // Nothing was deleted: the sale movements and their reversals are both there.
    expect(
      await db.query("SELECT id FROM stock_movements WHERE type IN ('sale', 'sale_void')"),
    ).toHaveLength(12);
  });

  it('voids only once when two voids overlap', async () => {
    const a = await product('A', [['A1', '2027-06-30', 100]]);
    const sold = await createSale(
      ctx,
      'A',
      sale({ customerId, lines: [{ productId: a, qty: 10 }], paid: 500 }),
      TODAY,
    );
    const both = await Promise.allSettled([
      voidSale(ctx, sold.id, 'ভুল'),
      voidSale(ctx, sold.id, 'ভুল'),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await stockOf(a)).toBe(100);
    expect((await getCustomer(db, customerId))!.balance).toBe(0);
  });

  it('numbers invoices in order and repairs a rewound counter', async () => {
    const p = await product('P', [['P1', '2027-06-30', 100]]);
    const one = () =>
      createSale(ctx, 'A', sale({ lines: [{ productId: p, qty: 1 }], paid: 1000 }), TODAY);
    // Saved at the same moment: still two different numbers.
    const [first, second] = await Promise.all([one(), one()]);
    expect([first.invoiceNo, second.invoiceNo]).toEqual(['A-000001', 'A-000002']);

    db.raw.prepare('DELETE FROM invoice_counters').run(); // as after restoring an old backup
    expect(await repairInvoiceCounter(db, 'A')).toBe(2);
    expect((await one()).invoiceNo).toBe('A-000003');
    expect(await db.query('SELECT DISTINCT invoice_no FROM sales')).toHaveLength(3);
  });

  it('blocks walk-in dues, expired stock and overselling unless confirmed', async () => {
    const p = await product('P', [['P1', '2027-06-30', 5]]);
    const old = await product('Old', [['O1', '2026-10-31', 50]]);
    const line = { productId: p, qty: 10 };

    await expect(createSale(ctx, 'A', sale({ lines: [] }), TODAY)).rejects.toThrow('emptyCart');
    await expect(
      createSale(ctx, 'A', sale({ lines: [{ productId: p, qty: 2 }], paid: 0 }), TODAY),
    ).rejects.toThrow('walkInNoDue');
    await expect(
      createSale(ctx, 'A', sale({ lines: [{ productId: old, qty: 1 }], paid: 1000 }), TODAY),
    ).rejects.toThrow('expiredOnly');
    await expect(createSale(ctx, 'A', sale({ lines: [line], paid: 2000 }), TODAY)).rejects.toThrow(
      'insufficientStock',
    );
    // A refused sale leaves nothing behind.
    expect(await db.query('SELECT id FROM sales')).toEqual([]);
    expect(await stockOf(p)).toBe(5);

    await createSale(ctx, 'A', sale({ lines: [line], paid: 2000, allowOversell: true }), TODAY);
    expect(await stockOf(p)).toBe(-5); // shows up later in the stock count
    // Change is not stored as "paid".
    expect(
      (await db.query<{ paid: number; due: number }>('SELECT paid, due FROM sales'))[0],
    ).toEqual({
      paid: 1200,
      due: 0,
    });
  });

  it('takes back some items as credit or cash, never more than was sold', async () => {
    const p = await product('P', [['P1', '2027-06-30', 100]]);
    const { id } = await createSale(
      ctx,
      'A',
      sale({ customerId, lines: [{ productId: p, qty: 40 }], discount: 800, paid: 1000 }),
      TODAY,
    );
    // 40 tablets = ৳48, − ৳8 discount = ৳40 total; paid ৳10, due ৳30
    const item = (await getSale(db, id))!.items[0]!;
    await expect(
      returnSaleItems(ctx, id, [{ saleItemId: item.id, qty: 41 }], 'credit'),
    ).rejects.toThrow('returnTooMuch');

    // 10 tablets back = ৳12 × (40/48) = ৳10 credit
    expect(await returnSaleItems(ctx, id, [{ saleItemId: item.id, qty: 10 }], 'credit')).toBe(1000);
    expect(await stockOf(p)).toBe(70);
    expect((await getCustomer(db, customerId))!.balance).toBe(2000);
    expect((await getSale(db, id))!.items[0]!.returned_qty).toBe(10);

    expect(await returnSaleItems(ctx, id, [{ saleItemId: item.id, qty: 30 }], 'cash')).toBe(3000);
    expect(
      await db.query("SELECT amount, note FROM cash_entries WHERE entry_type = 'sale_refund'"),
    ).toEqual([{ amount: 3000, note: 'A-000001' }]);
    await expect(
      returnSaleItems(ctx, id, [{ saleItemId: item.id, qty: 1 }], 'cash'),
    ).rejects.toThrow('returnTooMuch');
    await expect(voidSale(ctx, id, '')).rejects.toThrow('hasReturns');
  });
});

describe('returning items when the customer is short of cash', () => {
  it('takes the refund off the due first and pays the rest back in cash', async () => {
    const p = await product('P', [['P1', '2027-06-30', 100]]);
    // 100 tablets = ৳120; the customer has only ৳100, so ৳20 stays due.
    const { id } = await createSale(
      ctx,
      'A',
      sale({ customerId, lines: [{ productId: p, qty: 100 }], paid: 10000 }),
      TODAY,
    );
    const item = (await getSale(db, id))!.items[0]!;
    // They give back 25 tablets (৳30): ৳20 clears the due, ৳10 goes back in cash.
    expect(await returnSaleItems(ctx, id, [{ saleItemId: item.id, qty: 25 }], 'auto')).toBe(3000);
    expect((await getCustomer(db, customerId))!.balance).toBe(0);
    expect(
      await db.query("SELECT amount FROM cash_entries WHERE entry_type = 'sale_refund'"),
    ).toEqual([{ amount: 1000 }]);
    expect(await stockOf(p)).toBe(25);

    // A walk-in customer always gets cash, whatever was asked.
    const walkIn = await createSale(
      ctx,
      'A',
      sale({ lines: [{ productId: p, qty: 10 }], paid: 1200 }),
      TODAY,
    );
    const walkItem = (await getSale(db, walkIn.id))!.items[0]!;
    expect(
      await returnSaleItems(ctx, walkIn.id, [{ saleItemId: walkItem.id, qty: 5 }], 'auto'),
    ).toBe(600);
    expect(splitRefund(3000, 'auto', 2000)).toEqual({ credit: 2000, cash: 1000 });
    expect(splitRefund(3000, 'credit', 0)).toEqual({ credit: 3000, cash: 0 });
    expect(splitRefund(3000, 'cash', 9000)).toEqual({ credit: 0, cash: 3000 });
  });
});

describe('dues', () => {
  it('takes part payments, keeps a running balance and settles promises', async () => {
    const p = await product('P', [['P1', '2027-06-30', 1000]]);
    await createSale(
      ctx,
      'A',
      sale({ customerId, lines: [{ productId: p, qty: 500 }], paid: 10000, promiseDate: TODAY }),
      TODAY,
    ); // total ৳600, due ৳500, promised today
    await expect(
      receivePayment(ctx, { customerId, amount: 0, method: 'cash' }, TODAY),
    ).rejects.toThrow('badAmount');

    expect(await receivePayment(ctx, { customerId, amount: 20000, method: 'bkash' }, TODAY)).toBe(
      30000,
    );
    expect((await listPromises(db, customerId))[0]!.status).toBe('pending'); // ৳200 < promised ৳500

    await setPromise(ctx, { customerId, date: '2026-11-20', amount: null });
    expect((await listPromises(db, customerId)).map((x) => x.status).sort()).toEqual([
      'cancelled',
      'pending',
    ]);
    // A promise whose day has passed reads as missed, without anything being written.
    const late = async (today?: string) =>
      (await listPromises(db, customerId, today)).find((x) => x.promised_date === '2026-11-20')!
        .status;
    expect(await late(TODAY)).toBe('missed');
    expect(await late()).toBe('pending');

    await setPromise(ctx, { customerId, date: '2026-12-05', amount: null });
    expect(await receivePayment(ctx, { customerId, amount: 30000, method: 'cash' }, TODAY)).toBe(0);
    expect((await listPromises(db, customerId))[0]).toMatchObject({
      promised_date: '2026-12-05',
      status: 'kept',
    });

    const statement = await getStatement(db, customerId);
    expect(statement.map((r) => [r.entry_type, r.amount, r.balance, r.invoice_no])).toEqual([
      ['sale_due', 50000, 50000, 'A-000001'],
      ['payment', -20000, 30000, null],
      ['payment', -30000, 0, null],
    ]);
    // Paying more than the due leaves an advance.
    expect(await receivePayment(ctx, { customerId, amount: 5000, method: 'cash' }, TODAY)).toBe(
      -5000,
    );
  });
});
