import { afterEach, describe, expect, it } from 'vitest';
import type { RepoCtx } from '@/db/repos/base';
import { createCustomer, getCustomer, updateCustomer } from '@/db/repos/customersRepo';
import { adoptNewIdentity, ensureDevice, nextDeviceCode } from '@/db/repos/deviceRepo';
import { receivePayment } from '@/db/repos/ledgerRepo';
import { countOutbox } from '@/db/repos/outboxRepo';
import { addOpeningStock, createProduct, getProduct, updateProduct } from '@/db/repos/productsRepo';
import { createSale, repairInvoiceCounter, voidSale } from '@/db/repos/salesRepo';
import { getAllSettings, setSettings } from '@/db/repos/settingsRepo';
import { getSyncState, setSyncState } from '@/db/repos/syncRepo';
import { MAX_SKEW_MS, pull, push, QuotaReached, type SyncDeps } from '@/sync/engine';
import { quotaDay, READ_LIMIT, WRITE_LIMIT } from '@/sync/quota';
import type { Remote } from '@/sync/remote';
import { SYNCED_TABLES } from '@/sync/tables';
import { FakeCloud } from '../helpers/fakeRemote';
import { cloneTestDb, createTestDb, type NodeDb } from '../helpers/nodeDb';

const TODAY = '2026-11-26';
const open: NodeDb[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
});

interface Device {
  db: NodeDb;
  ctx: RepoCtx;
  code: string;
  deps: SyncDeps;
}

/** Each device has its own clock so "who wrote last" is under the test's control. */
function wire(
  db: NodeDb,
  ctx: RepoCtx,
  code: string,
  cloud: FakeCloud,
  clock: { now: number },
): Device {
  open.push(db);
  return {
    db,
    ctx,
    code,
    deps: { db, clock: ctx.clock, remote: cloud.remote(), now: () => clock.now },
  };
}

async function firstDevice(cloud: FakeCloud, clock: { now: number }): Promise<Device> {
  const db = createTestDb();
  const id = await ensureDevice(
    db,
    'দোকানের পিসি',
    () => new Date(clock.now),
    () => clock.now,
  );
  return wire(db, id.ctx, id.deviceCode, cloud, clock);
}

/** A new install that joins by downloading everything from the cloud. */
async function joinFresh(cloud: FakeCloud, clock: { now: number }): Promise<Device> {
  const db = createTestDb();
  const temp = await ensureDevice(
    db,
    'নতুন',
    () => new Date(clock.now),
    () => clock.now,
  );
  await pull({ db, clock: temp.ctx.clock, remote: cloud.remote(), now: () => clock.now });
  const id = await adoptNewIdentity(
    db,
    'বাসার ল্যাপটপ',
    'fresh',
    () => new Date(clock.now),
    () => clock.now,
  );
  return wire(db, id.ctx, id.deviceCode, cloud, clock);
}

const sync = async (d: Device) => {
  await push(d.deps);
  await pull(d.deps);
};
/** Everything synced, as plain rows, so two devices can be compared exactly. */
function snapshot(db: NodeDb) {
  return Object.fromEntries(
    SYNCED_TABLES.map((t) => [t, db.raw.prepare(`SELECT * FROM ${t} ORDER BY id`).all()]),
  );
}

async function stockedProduct(d: Device, name = 'Napa') {
  const id = await createProduct(d.ctx, {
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
  await addOpeningStock(d.ctx, {
    productId: id,
    batchNo: 'B1',
    expiryDate: '2028-01-31',
    qty: 1000,
    purchasePricePerPack: 1000,
    mrpPerPack: 1200,
  });
  return id;
}
const customerInput = {
  name: 'করিম',
  phone: null,
  village: null,
  address: null,
  father_or_ref: null,
  credit_limit: null,
  note: null,
  is_vip: false,
};
const sell = (
  d: Device,
  productId: string,
  qty: number,
  customerId: string | null = null,
  paid = 100_000_000,
) =>
  createSale(
    d.ctx,
    d.code,
    {
      customerId,
      lines: [{ productId, qty }],
      discount: 0,
      paid,
      paymentMethod: 'cash',
      roundToTaka: true,
    },
    TODAY,
  );

describe('two devices syncing through the cloud', () => {
  it('end up identical after selling offline on both and editing the same customer', async () => {
    const cloud = new FakeCloud();
    const clockA = { now: 1_800_000_000_000 };
    const clockB = { now: 1_800_000_000_500 };
    const a = await firstDevice(cloud, clockA);
    const p = await stockedProduct(a);
    const c = await createCustomer(a.ctx, customerInput);
    await sync(a);

    const b = await joinFresh(cloud, clockB);
    expect([a.code, b.code]).toEqual(['A', 'B']);
    await sync(b);
    await sync(a);
    expect(snapshot(b.db)).toEqual(snapshot(a.db));

    // A day apart and offline: both sell, both take the same customer's details in hand.
    cloud.online = false;
    clockA.now += 60_000;
    await sell(a, p, 30, c, 1000);
    await sell(a, p, 20);
    await updateCustomer(a.ctx, c, { ...customerInput, village: 'উত্তরপাড়া' });
    clockB.now += 120_000; // B's edit is the later one
    await sell(b, p, 50, c, 0);
    await updateCustomer(b.ctx, c, {
      ...customerInput,
      village: 'দক্ষিণপাড়া',
      credit_limit: 500000,
    });
    await receivePayment(b.ctx, { customerId: c, amount: 2000, method: 'cash' }, TODAY);
    await expect(push(a.deps)).rejects.toThrow('offline');
    expect(await countOutbox(a.db)).toBeGreaterThan(0); // nothing lost while offline

    cloud.online = true;
    await sync(a);
    await sync(b);
    await sync(a);
    expect(snapshot(b.db)).toEqual(snapshot(a.db));
    for (const d of [a, b]) {
      expect((await getProduct(d.db, p))!.stock_qty).toBe(900); // 1000 − 30 − 20 − 50
      // due: (3600 − 1000) + 6000 − 2000 = 6600; the later edit won as a whole row
      expect(await getCustomer(d.db, c)).toMatchObject({
        balance: 6600,
        village: 'দক্ষিণপাড়া',
        credit_limit: 500000,
      });
      expect(await countOutbox(d.db)).toBe(0);
    }
    const invoices = (
      a.db.raw.prepare('SELECT invoice_no FROM sales ORDER BY invoice_no').all() as {
        invoice_no: string;
      }[]
    ).map((r) => r.invoice_no);
    expect(invoices).toEqual(['A-000001', 'A-000002', 'B-000001']);
    // Syncing again changes nothing and costs no writes.
    const writes = cloud.writes;
    await sync(a);
    await sync(b);
    expect(cloud.writes).toBe(writes);
    expect(snapshot(b.db)).toEqual(snapshot(a.db));
  });

  it('copes with rows arriving in the wrong order', async () => {
    const cloud = new FakeCloud();
    const clock = { now: 1_800_000_000_000 };
    const a = await firstDevice(cloud, clock);
    const p = await stockedProduct(a);
    await sell(a, p, 10);
    await sync(a);

    // The second device receives everything backwards: sale items before the sale,
    // movements before the batch, the batch before the product.
    const backwards: Remote = {
      push: cloud.remote().push,
      pull: (after, size, onPage) =>
        cloud.remote().pull(after, size, async (docs) => {
          for (const doc of [...docs].reverse()) await onPage([doc]);
        }),
    };
    const db = createTestDb();
    const temp = await ensureDevice(
      db,
      'নতুন',
      () => new Date(clock.now),
      () => clock.now,
    );
    open.push(db);
    await pull({ db, clock: temp.ctx.clock, remote: backwards, now: () => clock.now });
    expect((await getProduct(db, p))!.stock_qty).toBe(990);
    expect(db.raw.prepare('SELECT COUNT(*) AS n FROM sale_items').get()).toEqual({ n: 1 });
  });

  it('gets later work back after restoring an old backup, and never reuses an invoice number', async () => {
    const cloud = new FakeCloud();
    const clock = { now: 1_800_000_000_000 };
    const a = await firstDevice(cloud, clock);
    const p = await stockedProduct(a);
    await sell(a, p, 10);
    await sync(a);
    const backup = cloneTestDb(a.db); // taken here

    clock.now += 60_000;
    await sell(a, p, 20);
    await sell(a, p, 30);
    await sync(a);
    const before = snapshot(a.db);

    // Disaster: the PC is restored from the old backup (same device, same identity).
    const restoredId = await ensureDevice(
      backup,
      'দোকানের পিসি',
      () => new Date(clock.now),
      () => clock.now,
    );
    const restored = wire(backup, restoredId.ctx, restoredId.deviceCode, cloud, clock);
    expect((await getProduct(restored.db, p))!.stock_qty).toBe(990);
    await pull(restored.deps);
    expect(snapshot(restored.db)).toEqual(before);
    expect(await repairInvoiceCounter(restored.db, 'A')).toBe(3);
    expect((await sell(restored, p, 1)).invoiceNo).toBe('A-000004');
  });

  it('gives a computer that joined from a backup its own identity', async () => {
    const cloud = new FakeCloud();
    const clock = { now: 1_800_000_000_000 };
    const a = await firstDevice(cloud, clock);
    const p = await stockedProduct(a);
    await sell(a, p, 10);
    await setSettings(a.db, {
      pin_hash: 'x',
      pin_salt: 'y',
      backup_dir: '/drive',
      onboarding_done: '1',
    });
    await sync(a);
    await updateProduct(a.ctx, p, { ...(await productInput(a, p)), rack: 'তাক ৯' }); // not pushed yet

    const copy = cloneTestDb(a.db);
    open.push(copy);
    const before = await getAllSettings(copy);
    const joined = await adoptNewIdentity(
      copy,
      'বাসার ল্যাপটপ',
      'restored',
      () => new Date(clock.now),
      () => clock.now,
    );
    const after = await getAllSettings(copy);
    expect(joined.deviceCode).toBe('B');
    expect(after.device_id).not.toBe(before.device_id);
    expect(after).toMatchObject({ device_code: 'B', onboarding_done: '1' });
    expect(after.pin_hash ?? '').toBe('');
    expect(after.backup_dir ?? '').toBe('');
    // Device A's unsent change is A's to send: only the new devices row waits here.
    expect(copy.raw.prepare('SELECT tbl FROM sync_outbox').all()).toEqual([{ tbl: 'devices' }]);
    expect(copy.raw.prepare('SELECT COUNT(*) AS n FROM invoice_counters').get()).toEqual({ n: 0 });
    expect(
      (
        copy.raw.prepare('SELECT code FROM devices WHERE deleted = 0 ORDER BY code').all() as {
          code: string;
        }[]
      ).map((r) => r.code),
    ).toEqual(['A', 'B']);
    expect(
      (await sell(wire(copy, joined.ctx, joined.deviceCode, cloud, clock), p, 1)).invoiceNo,
    ).toBe('B-000001');
    expect(nextDeviceCode(['A', 'B', 'D'])).toBe('C');
    expect(nextDeviceCode('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''))).toBe('AA');
  });
});

async function productInput(d: Device, id: string) {
  const p = (await getProduct(d.db, id))!;
  return {
    kind: p.kind,
    name: p.name,
    name_bn: p.name_bn,
    company_id: p.company_id,
    generic_name: p.generic_name,
    strength: p.strength,
    dosage_form: p.dosage_form,
    category: p.category,
    base_unit: p.base_unit,
    pack_unit: p.pack_unit,
    units_per_pack: p.units_per_pack,
    mrp_per_pack: p.mrp_per_pack,
    purchase_price_per_pack: p.purchase_price_per_pack,
    reorder_level: p.reorder_level,
    track_expiry: !!p.track_expiry,
    allow_loose_sale: !!p.allow_loose_sale,
    rx_required: !!p.rx_required,
    rack: p.rack,
    barcode: p.barcode,
    note: p.note,
  };
}

describe('sync guards', () => {
  it('counts a sale voided on two computers while offline only once', async () => {
    const cloud = new FakeCloud();
    const clockA = { now: 1_800_000_000_000 };
    const clockB = { now: 1_800_000_000_500 };
    const a = await firstDevice(cloud, clockA);
    const p = await stockedProduct(a);
    const c = await createCustomer(a.ctx, customerInput);
    const sold = await sell(a, p, 100, c, 2000); // ৳120, ৳20 paid, ৳100 due
    await sync(a);
    const b = await joinFresh(cloud, clockB);
    await sync(b);

    clockA.now += 60_000;
    clockB.now += 90_000;
    await voidSale(a.ctx, sold.id, 'ভুল');
    await voidSale(b.ctx, sold.id, 'ভুল');
    await sync(a);
    await sync(b);
    await sync(a);
    for (const d of [a, b]) {
      expect((await getProduct(d.db, p))!.stock_qty).toBe(1000);
      expect((await getCustomer(d.db, c))!.balance).toBe(0);
    }
  });

  it('sends again once a wrong clock is fixed, however many rows were held', async () => {
    const cloud = new FakeCloud();
    cloud.tellsTime = true;
    const clock = { now: cloud.time + MAX_SKEW_MS * 3 }; // this PC is 15 minutes fast
    const a = await firstDevice(cloud, clock);
    for (let i = 0; i < 450; i += 1) await createCustomer(a.ctx, customerInput);
    expect(await push(a.deps)).toMatchObject({ pushed: 0, held: 451 });

    clock.now = cloud.time + 1000; // the owner fixed the clock
    let sent = 0;
    for (let i = 0; i < 3; i += 1) sent += (await push(a.deps)).pushed;
    expect(sent).toBe(451);
    expect(await countOutbox(a.db)).toBe(0);
  });

  it('carries on a big download where it stopped when the free reads run out', async () => {
    const cloud = new FakeCloud();
    const clock = { now: 1_800_000_000_000 };
    const a = await firstDevice(cloud, clock);
    for (let i = 0; i < 1200; i += 1) await createCustomer(a.ctx, customerInput);
    for (let i = 0; i < 4; i += 1) {
      await push(a.deps);
      cloud.time += 10 * 60_000; // the uploads were minutes apart
      clock.now += 10 * 60_000;
    }

    const db = createTestDb();
    open.push(db);
    const temp = await ensureDevice(
      db,
      'নতুন',
      () => new Date(clock.now),
      () => clock.now,
    );
    const deps = { db, clock: temp.ctx.clock, remote: cloud.remote(), now: () => clock.now };
    await setSyncState(db, {
      quota_day: quotaDay(clock.now),
      quota_writes: '0',
      quota_reads: String(READ_LIMIT - 500), // room for one page only
    });
    await expect(pull(deps)).rejects.toBeInstanceOf(QuotaReached);
    const count = () =>
      (db.raw.prepare('SELECT COUNT(*) AS n FROM customers').get() as { n: number }).n;
    expect(count()).toBeGreaterThan(0);
    expect(Number((await getSyncState(db)).pull_cursor)).toBeGreaterThan(0);

    clock.now += 26 * 3_600_000; // the next quota day: only the rest is read
    cloud.reads = 0;
    await pull(deps);
    expect(count()).toBe(1200);
    expect(cloud.reads).toBeLessThan(1201);
  });

  it('stops at the daily free limit and starts again the next day', async () => {
    const cloud = new FakeCloud();
    const clock = { now: 1_800_000_000_000 };
    const a = await firstDevice(cloud, clock);
    await stockedProduct(a);
    await setSyncState(a.db, {
      quota_day: quotaDay(clock.now),
      quota_writes: String(WRITE_LIMIT),
      quota_reads: '0',
    });
    await expect(push(a.deps)).rejects.toBeInstanceOf(QuotaReached);
    expect(cloud.writes).toBe(0);

    clock.now += 26 * 3_600_000; // the next quota day
    const outcome = await push(a.deps);
    expect(outcome.pushed).toBeGreaterThan(0);
    expect(Number((await getSyncState(a.db)).quota_writes)).toBe(outcome.pushed);
  });

  it('holds master data back while the PC clock is wrong, but still sends ledger rows', async () => {
    const cloud = new FakeCloud();
    const clock = { now: cloud.time + MAX_SKEW_MS * 3 }; // this PC is 15 minutes fast
    const a = await firstDevice(cloud, clock);
    const first = await push(a.deps); // the devices row; the reply reveals the skew
    expect(first.pushed).toBe(1);
    expect(Math.abs(Number((await getSyncState(a.db)).clock_skew_ms))).toBeGreaterThan(MAX_SKEW_MS);

    await stockedProduct(a); // product + batch (held) and one stock movement (sent)
    const held = await push(a.deps);
    expect(held).toMatchObject({ pushed: 1, held: 2 });
    expect([...cloud.docs.values()].map((d) => d.t).sort()).toEqual(['devices', 'stock_movements']);

    await setSyncState(a.db, { clock_skew_ms: '0' }); // the owner fixed the clock
    expect((await push(a.deps)).pushed).toBe(2);
    expect(await countOutbox(a.db)).toBe(0);
  });
});
