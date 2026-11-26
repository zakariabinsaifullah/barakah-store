import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DeviceRow, SyncOutboxRow } from '@/db/schema';
import { type RepoCtx, SyncBatch } from '@/db/repos/base';
import { ensureDevice, getDevice, renameDevice } from '@/db/repos/deviceRepo';
import { countOutbox } from '@/db/repos/outboxRepo';
import { getAllSettings, setSettings } from '@/db/repos/settingsRepo';
import { compareHlc } from '@/domain/hlc';
import { SYNCED_TABLES } from '@/sync/tables';
import { createTestDb, type NodeDb, runMigrations } from '../helpers/nodeDb';

const SYNC_COLS = ['id', 'created_at', 'updated_at', 'hlc', 'device_id', 'deleted'];
const fixedNow = () => new Date('2026-11-26T08:00:00Z');

let db: NodeDb;
let ctx: RepoCtx;

beforeEach(async () => {
  db = createTestDb();
  ctx = (await ensureDevice(db, 'দোকানের পিসি', fixedNow)).ctx;
});
afterEach(() => db.close());

const outbox = () => db.query<SyncOutboxRow>('SELECT * FROM sync_outbox ORDER BY seq');

describe('schema', () => {
  it('migrations run twice without harm', () => {
    const count = () =>
      (db.raw.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get() as { n: number }).n;
    const before = count();
    runMigrations(db.raw);
    expect(count()).toBe(before);
    expect(before).toBeGreaterThanOrEqual(2);
  });

  it('every synced table exists and has the sync columns', () => {
    for (const table of SYNCED_TABLES) {
      const cols = (db.raw.pragma(`table_info(${table})`) as { name: string }[]).map((c) => c.name);
      expect(cols.length, table).toBeGreaterThan(0);
      for (const c of SYNC_COLS) expect(cols, `${table}.${c}`).toContain(c);
    }
  });

  it('SYNCED_TABLES lists every table that has an hlc column', () => {
    const tables = db.raw
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[];
    const withHlc = tables
      .map((t) => t.name)
      .filter((t) =>
        (db.raw.pragma(`table_info(${t})`) as { name: string }[]).some((c) => c.name === 'hlc'),
      );
    expect(withHlc.sort()).toEqual([...SYNCED_TABLES].sort());
  });

  it('views work on an empty shop', async () => {
    for (const v of [
      'v_batch_stock',
      'v_product_stock',
      'v_customer_balance',
      'v_supplier_balance',
    ]) {
      expect(await db.query(`SELECT * FROM ${v}`), v).toEqual([]);
    }
  });

  it('query refuses to change data', async () => {
    await expect(db.query("DELETE FROM app_settings WHERE key = 'x'")).rejects.toThrow();
  });
});

describe('device identity', () => {
  it('is created once on first run with code A', async () => {
    const settings = await getAllSettings(db);
    expect(settings.device_code).toBe('A');
    expect(settings.device_id).toBe(ctx.deviceId);
    const device = await getDevice(db, ctx.deviceId);
    expect(device).toMatchObject({ code: 'A', name: 'দোকানের পিসি', deleted: 0 });
    expect(device?.created_at).toBe('2026-11-26T14:00:00.000+06:00');

    const again = await ensureDevice(db, 'অন্য নাম', fixedNow);
    expect(again.created).toBe(false);
    expect(again.ctx.deviceId).toBe(ctx.deviceId);
    expect(await db.query('SELECT id FROM devices')).toHaveLength(1);
  });

  it('keeps stamps increasing after a restart with a wrong clock', async () => {
    const before = (await getDevice(db, ctx.deviceId))!.hlc;
    const restarted = await ensureDevice(db, 'x', fixedNow, () => 1000); // PC clock reset to 1970
    await renameDevice(restarted.ctx, 'বাসার ল্যাপটপ');
    const after = (await getDevice(db, ctx.deviceId))!;
    expect(after.name).toBe('বাসার ল্যাপটপ');
    expect(compareHlc(after.hlc, before)).toBe(1);
  });
});

describe('SyncBatch', () => {
  it('stamps a new row and queues exactly one outbox row', async () => {
    const batch = new SyncBatch(ctx);
    const id = batch.insert('companies', { name: 'Square', kind: 'pharma', search_text: 'square' });
    await batch.commit();

    const [row] = await db.query<Record<string, unknown>>('SELECT * FROM companies WHERE id = ?', [
      id,
    ]);
    expect(row).toMatchObject({
      name: 'Square',
      device_id: ctx.deviceId,
      deleted: 0,
      created_at: '2026-11-26T14:00:00.000+06:00',
      updated_at: '2026-11-26T14:00:00.000+06:00',
    });
    expect(String(row!.hlc).endsWith(`:${ctx.deviceId}`)).toBe(true);
    const queued = (await outbox()).filter((o) => o.tbl === 'companies');
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ row_id: id, attempts: 0 });
  });

  it('coalesces repeated edits of one row into one outbox row with a newer stamp', async () => {
    const b1 = new SyncBatch(ctx);
    const id = b1.insert('companies', { name: 'Squar' });
    await b1.commit();
    const [first] = await db.query<{ hlc: string }>('SELECT hlc FROM companies WHERE id = ?', [id]);
    db.raw.prepare('UPDATE sync_outbox SET attempts = 3 WHERE row_id = ?').run(id);

    const b2 = new SyncBatch(ctx);
    b2.update('companies', id, { name: 'Square' });
    await b2.commit();

    const [second] = await db.query<{ hlc: string; name: string }>(
      'SELECT hlc, name FROM companies WHERE id = ?',
      [id],
    );
    expect(second!.name).toBe('Square');
    expect(compareHlc(second!.hlc, first!.hlc)).toBe(1);
    const queued = (await outbox()).filter((o) => o.row_id === id);
    expect(queued).toHaveLength(1);
    expect(queued[0]!.attempts).toBe(0);
  });

  it('is atomic: one bad statement undoes the whole action', async () => {
    const before = await countOutbox(db);
    const batch = new SyncBatch(ctx);
    batch.insert('companies', { name: 'Beximco' });
    batch.insert('companies', { name: 'Bad', kind: 'not-a-kind' }); // CHECK fails
    await expect(batch.commit()).rejects.toThrow();
    expect(await db.query('SELECT id FROM companies')).toEqual([]);
    expect(await countOutbox(db)).toBe(before);
  });

  it('soft deletes instead of removing rows', async () => {
    const b1 = new SyncBatch(ctx);
    const id = b1.insert('customers', { name: 'রহিম' });
    await b1.commit();
    const b2 = new SyncBatch(ctx);
    b2.softDelete('customers', id);
    await b2.commit();
    const rows = await db.query<{ deleted: number }>('SELECT deleted FROM customers WHERE id = ?', [
      id,
    ]);
    expect(rows).toEqual([{ deleted: 1 }]);
    expect(await db.query('SELECT * FROM v_customer_balance')).toEqual([]);
  });

  it('keeps ledgers append-only', async () => {
    const batch = new SyncBatch(ctx);
    expect(() => batch.update('stock_movements', 'x', { qty: 1 })).toThrow(/append-only/);
    expect(() => batch.softDelete('customer_ledger', 'x')).toThrow(/append-only/);
    expect(() => batch.update('supplier_ledger', 'x', { amount: 1 })).toThrow(/append-only/);
  });

  it('refuses hand-written sync columns, bad names and raw writes to synced tables', async () => {
    const batch = new SyncBatch(ctx);
    expect(() => batch.insert('companies', { name: 'x', hlc: 'fake' })).toThrow(/managed/);
    expect(() => batch.update('companies', 'id', { deleted: 1 })).toThrow(/managed/);
    expect(() => batch.insert('companies', { 'name; DROP TABLE x': 'x' })).toThrow(/Bad column/);
    expect(() => batch.insert('app_settings' as never, { key: 'a' })).toThrow(/Not a synced/);
    expect(() => batch.local({ sql: "UPDATE products SET name = 'x'" })).toThrow();
    expect(() => batch.local({ sql: "insert into customers(id) values ('x')" })).toThrow();
    expect(batch.size).toBe(0);
  });

  it('computes stock and balances from the views', async () => {
    const batch = new SyncBatch(ctx);
    const productId = batch.insert('products', {
      kind: 'medicine',
      name: 'Napa',
      base_unit: 'pcs',
      pack_unit: 'strip',
      units_per_pack: 10,
      mrp_per_pack: 1200,
    });
    const batchId = batch.insert('batches', {
      product_id: productId,
      batch_no: 'B1',
      expiry_date: '2027-08-31',
      units_per_pack: 10,
      mrp_per_pack: 1200,
      received_at: '2026-11-26T14:00:00.000+06:00',
    });
    const move = (qty: number, type: string) =>
      batch.insert('stock_movements', {
        batch_id: batchId,
        product_id: productId,
        qty,
        type,
        moved_at: '2026-11-26T14:00:00.000+06:00',
      });
    move(200, 'opening');
    move(-53, 'sale');
    const customerId = batch.insert('customers', { name: 'করিম' });
    const ledger = (amount: number, entry_type: string) =>
      batch.insert('customer_ledger', {
        customer_id: customerId,
        entry_type,
        amount,
        entry_at: '2026-11-26T14:00:00.000+06:00',
      });
    ledger(50000, 'sale_due');
    ledger(-20000, 'payment');
    ledger(-5000, 'return_credit');
    await batch.commit();

    expect(await db.query('SELECT qty, nearest_expiry FROM v_product_stock')).toEqual([
      { qty: 147, nearest_expiry: '2027-08-31' },
    ]);
    expect(await db.query('SELECT balance FROM v_customer_balance')).toEqual([{ balance: 25000 }]);
    // 1 device + 1 product + 1 batch + 2 movements + 1 customer + 3 ledger rows
    expect(await countOutbox(db)).toBe(9);
  });
});

describe('settings', () => {
  it('saves and overwrites per-device settings without touching the outbox', async () => {
    const before = await countOutbox(db);
    await setSettings(db, { language: 'en', font_size: '18' });
    await setSettings(db, { language: 'bn' });
    expect(await getAllSettings(db)).toMatchObject({ language: 'bn', font_size: '18' });
    expect(await countOutbox(db)).toBe(before);
    const dev = await db.query<DeviceRow>('SELECT * FROM devices');
    expect(dev).toHaveLength(1);
  });
});
