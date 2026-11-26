/** Device identity: created once on first run, then reused. */
import type { Db } from '@/db/client';
import type { DeviceRow } from '@/db/schema';
import { toDhakaIso } from '@/domain/dates';
import { Hlc } from '@/domain/hlc';
import { newId } from '@/domain/ids';
import { type RepoCtx, SyncBatch } from './base';
import { getAllSettings, setSettingStmt } from './settingsRepo';

export const DEFAULT_DEVICE_CODE = 'A';

export interface DeviceIdentity {
  ctx: RepoCtx;
  deviceCode: string;
  created: boolean;
}

/**
 * Loads this device's identity, creating it (device id, code "A", devices row) on first run.
 * Returns the context every repository write needs.
 */
export async function ensureDevice(
  db: Db,
  defaultName: string,
  now: () => Date = () => new Date(),
  wallClock: () => number = Date.now,
): Promise<DeviceIdentity> {
  const settings = await getAllSettings(db);
  if (settings.device_id && settings.device_code) {
    const last = await db.query<{ value: string | null }>(
      "SELECT value FROM sync_state WHERE key = 'hlc_last'",
    );
    const lastHlc = last[0]?.value ?? null;
    // Only reuse the saved clock when it was written by this same device.
    const own = lastHlc && lastHlc.endsWith(`:${settings.device_id}`) ? lastHlc : null;
    const clock = new Hlc(settings.device_id, own, wallClock);
    if (lastHlc && !own) clock.receive(lastHlc);
    return {
      ctx: { db, clock, deviceId: settings.device_id, now },
      deviceCode: settings.device_code,
      created: false,
    };
  }

  const deviceId = newId();
  const ctx: RepoCtx = { db, clock: new Hlc(deviceId, null, wallClock), deviceId, now };
  const batch = new SyncBatch(ctx);
  batch.insert('devices', {
    id: deviceId,
    code: DEFAULT_DEVICE_CODE,
    name: defaultName,
    last_seen_at: toDhakaIso(now()),
  });
  batch.local(setSettingStmt('device_id', deviceId));
  batch.local(setSettingStmt('device_code', DEFAULT_DEVICE_CODE));
  await batch.commit();
  return { ctx, deviceCode: DEFAULT_DEVICE_CODE, created: true };
}

/** Changes whenever any synced row is written: used to tell if a new backup is needed. */
export async function getChangeMark(db: Db): Promise<string> {
  const rows = await db.query<{ value: string | null }>(
    "SELECT value FROM sync_state WHERE key = 'hlc_last'",
  );
  return rows[0]?.value ?? '';
}

export async function getDevice(db: Db, id: string): Promise<DeviceRow | null> {
  const rows = await db.query<DeviceRow>('SELECT * FROM devices WHERE id = ? AND deleted = 0', [
    id,
  ]);
  return rows[0] ?? null;
}

export async function renameDevice(ctx: RepoCtx, name: string): Promise<void> {
  const batch = new SyncBatch(ctx);
  batch.update('devices', ctx.deviceId, { name });
  await batch.commit();
}

// ───────── joining an existing shop (PLAN §11.6) ─────────

/** The next unused device letter: A, B, … Z, then AA, AB, … */
export function nextDeviceCode(used: readonly string[]): string {
  const taken = new Set(used.map((c) => c.toUpperCase()));
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (const a of letters) if (!taken.has(a)) return a;
  for (const a of letters) for (const b of letters) if (!taken.has(a + b)) return a + b;
  throw new Error('No free device code');
}

/**
 * Gives this computer its own identity after it joined a shop that already exists.
 * A backup restored here still carries the first computer's identity, PIN, backup folder,
 * unsent changes and invoice counter: all of that is reset in one transaction.
 * The pull cursor is kept, so only what changed since the backup is downloaded.
 */
export async function adoptNewIdentity(
  db: Db,
  name: string,
  /**
   * "restored": a backup of another computer was restored here, so the identity in the
   * database belongs to that computer and its devices row must stay.
   * "fresh": a new install that downloaded everything; its own unsent "A" row is dropped.
   */
  mode: 'restored' | 'fresh',
  now: () => Date = () => new Date(),
  wallClock: () => number = Date.now,
): Promise<DeviceIdentity> {
  const settings = await getAllSettings(db);
  const previousId = settings.device_id ?? '';
  const devices = await db.query<{ id: string; code: string }>(
    'SELECT id, code FROM devices WHERE deleted = 0',
  );
  const dropOwnRow = mode === 'fresh' && devices.some((d) => d.id === previousId);
  const code = nextDeviceCode(
    devices.filter((d) => !(dropOwnRow && d.id === previousId)).map((d) => d.code),
  );

  const deviceId = newId();
  const last = await db.query<{ value: string | null }>(
    "SELECT value FROM sync_state WHERE key = 'hlc_last'",
  );
  const clock = new Hlc(deviceId, null, wallClock);
  if (last[0]?.value) clock.receive(last[0].value);
  const ctx: RepoCtx = { db, clock, deviceId, now };

  if (dropOwnRow) {
    const old = new SyncBatch({
      ...ctx,
      deviceId: previousId,
      clock: new Hlc(previousId, null, wallClock),
    });
    old.softDelete('devices', previousId);
    await old.commit();
  }
  const batch = new SyncBatch(ctx);
  // A restored backup's unsent changes belong to the other computer, which will send them itself.
  // A fresh install's outbox only holds its own dropped "A" row, which should sync as deleted.
  if (mode === 'restored') batch.local({ sql: 'DELETE FROM sync_outbox' });
  batch.local({ sql: 'DELETE FROM invoice_counters' });
  batch.local({ sql: 'DELETE FROM dismissed_alerts' });
  batch.local({
    sql: "DELETE FROM app_settings WHERE key IN ('pin_hash', 'pin_salt', 'backup_dir', 'last_backup_at', 'backup_mark', 'backup_sales_count', 'cash_base_date', 'cash_base_amount')",
  });
  batch.local(setSettingStmt('device_id', deviceId));
  batch.local(setSettingStmt('device_code', code));
  batch.insert('devices', { id: deviceId, code, name, last_seen_at: toDhakaIso(now()) });
  await batch.commit();

  // The join must never finish with the identity that came inside the backup.
  const after = await getAllSettings(db);
  if (after.device_id !== deviceId || after.device_id === previousId)
    throw new Error('identity not reset');
  return { ctx, deviceCode: code, created: true };
}
