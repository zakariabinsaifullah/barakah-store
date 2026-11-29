import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  dismissAlert,
  getTodayNumbers,
  listDismissed,
  loadAlertFacts,
} from '@/db/repos/alertsRepo';
import type { RepoCtx } from '@/db/repos/base';
import { createCompany, createSr } from '@/db/repos/companiesRepo';
import { createCustomer } from '@/db/repos/customersRepo';
import { ensureDevice } from '@/db/repos/deviceRepo';
import { receivePayment, setPromise } from '@/db/repos/ledgerRepo';
import { saveLicense } from '@/db/repos/licensesRepo';
import { addOpeningStock, createProduct } from '@/db/repos/productsRepo';
import { createSale } from '@/db/repos/salesRepo';
import { buildAlerts, groupAlerts } from '@/domain/alerts';
import { weekdayOf } from '@/domain/dates';
import { createTestDb, type NodeDb } from '../helpers/nodeDb';

const TODAY = '2026-11-26'; // a Thursday
let db: NodeDb;
let ctx: RepoCtx;

beforeEach(async () => {
  db = createTestDb();
  ctx = (await ensureDevice(db, 'পিসি', () => new Date('2026-11-26T08:00:00Z'))).ctx;
});
afterEach(() => db.close());

async function product(name: string, reorder: number, batches: [expiry: string, qty: number][]) {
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
    reorder_level: reorder,
    track_expiry: true,
    allow_loose_sale: true,
    rx_required: false,
    rack: null,
    barcode: null,
    note: null,
  });
  for (const [expiryDate, qty] of batches) {
    await addOpeningStock(ctx, {
      productId: id,
      batchNo: expiryDate,
      expiryDate,
      qty,
      purchasePricePerPack: 1000,
      mrpPerPack: 1200,
    });
  }
  return id;
}
const customer = (name: string, creditLimit: number | null, due = 0) =>
  createCustomer(
    ctx,
    {
      name,
      phone: null,
      village: null,
      address: null,
      father_or_ref: null,
      credit_limit: creditLimit,
      note: null,
      is_vip: false,
    },
    due,
  );

describe("today's alerts", () => {
  it('finds every kind of alert from real data and hides dismissed ones for today', async () => {
    await product('Expired', 0, [['2026-10-31', 20]]);
    await product('Week', 0, [['2026-11-30', 20]]); // 4 days left
    await product('Month', 0, [['2026-12-20', 20]]); // 24 days left
    await product('Fine', 0, [['2028-01-31', 500]]);
    await product('Low', 50, [['2028-01-31', 30]]);
    await product('Out', 50, []);
    await product('Stale', 10, [['2026-10-31', 20]]); // only expired stock: nothing to sell
    await product('NoLevel', 0, []); // no reorder level → never a stock alert

    const today = await customer('আজ দিবে', null, 50000);
    await setPromise(ctx, { customerId: today, date: TODAY, amount: 20000 });
    const late = await customer('দেয়নি', null, 30000);
    await setPromise(ctx, { customerId: late, date: '2026-11-20', amount: null });
    const cleared = await customer('শোধ করেছে', null, 10000);
    await setPromise(ctx, { customerId: cleared, date: TODAY, amount: null });
    await receivePayment(ctx, { customerId: cleared, amount: 10000, method: 'cash' }, TODAY);
    await customer('সীমা পার', 100000, 150000);
    await customer('সীমার ভিতরে', 100000, 50000);

    const square = await createCompany(ctx, {
      name: 'Square',
      name_bn: null,
      kind: 'pharma',
      phone: null,
      address: null,
      note: null,
    });
    const sr = { phone: '01712345678', phone2: null, visit_note: null, note: null };
    await createSr(ctx, square, { ...sr, name: 'আজ আসবে', visit_days: [weekdayOf(TODAY), 6] });
    await createSr(ctx, square, {
      ...sr,
      name: 'অন্য দিন',
      visit_days: [(weekdayOf(TODAY) + 1) % 7],
    });

    const license = { number: 'DL-1', remind_days_before: 30, note: null };
    await saveLicense(ctx, { ...license, name: 'ড্রাগ লাইসেন্স', expiry_date: '2026-12-10' }); // 14 days
    await saveLicense(ctx, { ...license, name: 'ট্রেড লাইসেন্স', expiry_date: '2027-06-30' }); // far away

    const facts = await loadAlertFacts(db, TODAY, true);
    const alerts = buildAlerts(facts, TODAY, weekdayOf(TODAY));
    const byKind = Object.fromEntries(
      groupAlerts(alerts).map((g) => [g.kind, g.items.map((a) => a.name)]),
    );
    expect(byKind).toEqual({
      expired: ['Expired', 'Stale'],
      expiry7: ['Week'],
      expiry30: ['Month'],
      stockOut: ['Out', 'Stale'],
      stockLow: ['Low'],
      promiseToday: ['আজ দিবে'],
      promiseMissed: ['দেয়নি'],
      overLimit: ['সীমা পার'],
      srVisit: ['Square'],
      license: ['ড্রাগ লাইসেন্স'],
      backup: [''],
    });
    const promise = alerts.find((a) => a.kind === 'promiseToday')!;
    expect(promise).toMatchObject({ amount: 20000, severity: 'warning' });
    expect(alerts.find((a) => a.kind === 'promiseMissed')!.amount).toBe(30000); // whole due
    expect(alerts.find((a) => a.kind === 'srVisit')!).toMatchObject({
      sub: 'আজ আসবে',
      phone: '01712345678',
    });
    expect(alerts.find((a) => a.kind === 'expired')!.route).toMatch(/^\/medicine\//);

    // "আজকের জন্য লুকান": hidden today, back tomorrow.
    await dismissAlert(db, promise.key, TODAY);
    expect(
      groupAlerts(alerts, await listDismissed(db, TODAY)).some((g) => g.kind === 'promiseToday'),
    ).toBe(false);
    expect((await listDismissed(db, '2026-11-27')).size).toBe(0);
    // With a fresh backup that alert is gone.
    expect(
      buildAlerts({ ...facts, backupStale: false }, TODAY, weekdayOf(TODAY)).some(
        (a) => a.kind === 'backup',
      ),
    ).toBe(false);
  });

  it("adds up today's numbers", async () => {
    const p = await product('P', 0, [['2028-01-31', 1000]]);
    const c = await customer('করিম', null);
    const sale = (qty: number, paid: number, method: 'cash' | 'bkash', customerId: string | null) =>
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
    await sale(100, 12000, 'cash', null); // ৳120 cash, cost ৳100
    await sale(50, 6000, 'bkash', null); // ৳60 by bKash
    await sale(100, 2000, 'cash', c); // ৳120: ৳20 cash, ৳100 due
    await receivePayment(ctx, { customerId: c, amount: 4000, method: 'cash' }, TODAY);
    await receivePayment(ctx, { customerId: c, amount: 1000, method: 'bkash' }, TODAY);

    expect(await getTodayNumbers(db, TODAY)).toEqual({
      sales: 30000,
      saleCount: 3,
      profit: 5000, // 30000 − cost 25000
      cashIn: 18000, // 12000 + 2000 + 4000
      dueGiven: 10000,
      dueCollected: 5000,
      expenses: 0,
    });
    expect((await getTodayNumbers(db, '2026-11-27')).sales).toBe(0);
  });
});
