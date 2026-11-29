/**
 * Backups: a consistent copy of the database (VACUUM INTO, done in Rust) written to the folder
 * the owner chose — normally one that Google Drive for Desktop keeps in sync.
 */
import { invoke } from '@tauri-apps/api/core';
import { join } from '@tauri-apps/api/path';
import type { AppInfo } from '@/app/appContext';
import { APP_FILE_PREFIX } from '@/config/app';
import { DbError } from '@/db/client';
import { getChangeMark } from '@/db/repos/deviceRepo';
import { countSales } from '@/db/repos/salesRepo';
import { getAllSettings, setSettings } from '@/db/repos/settingsRepo';
import { daysBetween, dhakaDateOf, toDhakaIso, todayDhaka } from '@/domain/dates';
import { SYNCED_TABLES } from '@/sync/tables';

export const DEFAULT_KEEP = 30;
export const STALE_DAYS = 3;
export const SALES_PER_BACKUP = 100;

export interface BackupState {
  dir: string | null;
  keep: number;
  lastAt: string | null;
  /** No folder chosen, or the last backup is 3 or more days old. */
  stale: boolean;
}

export interface BackupInfo {
  path: string;
  size: number;
  sha256: string;
}

export interface BackupValidation {
  ok: boolean;
  schema_version: number | null;
  shop_name: string | null;
  created_at: string | null;
  products: number;
  customers: number;
  sales: number;
}

export function parseBackupState(raw: Record<string, string | undefined>): BackupState {
  const lastAt = raw.last_backup_at || null;
  const keep = Number(raw.backup_keep);
  return {
    dir: raw.backup_dir || null,
    keep: Number.isInteger(keep) && keep >= 1 ? keep : DEFAULT_KEEP,
    lastAt,
    stale:
      !raw.backup_dir || !lastAt || daysBetween(dhakaDateOf(lastAt), todayDhaka()) >= STALE_DAYS,
  };
}

export class BackupError extends Error {
  /** `code` maps to the i18n key `backup.error.<code>`. */
  constructor(readonly code: string) {
    super(code);
    this.name = 'BackupError';
  }
}

const samePath = (a: string, b: string) => a.replace(/[\\/]+$/, '') === b.replace(/[\\/]+$/, '');
const isInside = (child: string, parent: string) => {
  const p = parent.replace(/[\\/]+$/, '');
  return samePath(child, p) || child.startsWith(`${p}/`) || child.startsWith(`${p}\\`);
};

/** The live database must never sit inside the folder that Drive syncs. */
export function checkBackupDir(dir: string, dataDir: string): void {
  if (isInside(dataDir, dir)) throw new BackupError('holdsData');
}

/**
 * Makes a backup now. `dir` overrides the saved folder (pen-drive backup).
 * Older backups of this device beyond the keep count are removed afterwards.
 */
export async function backupNow(app: AppInfo, opts: { dir?: string } = {}): Promise<BackupInfo> {
  const { db } = app.ctx;
  const before = await getAllSettings(db);
  const state = parseBackupState(before);
  const dir = opts.dir ?? state.dir;
  if (!dir) throw new BackupError('noFolder');
  checkBackupDir(dir, app.dataDir);

  // Written first so the backup file itself records when it was made.
  const now = toDhakaIso(app.ctx.now());
  const marks = {
    last_backup_at: now,
    backup_mark: await getChangeMark(db),
    backup_sales_count: String(await countSales(db)),
  };
  await setSettings(db, marks);

  const stamp = `${now.slice(0, 10)}_${now.slice(11, 13)}${now.slice(14, 16)}`;
  const base = `${APP_FILE_PREFIX}_${app.deviceCode}_${stamp}`;
  try {
    let info: BackupInfo;
    try {
      info = await invoke<BackupInfo>('db_backup', { destPath: await join(dir, `${base}.db`) });
    } catch (e) {
      // A second backup within the same minute gets the seconds added to its name.
      if (!(e && typeof e === 'object' && 'code' in e && e.code === 'exists')) throw e;
      info = await invoke<BackupInfo>('db_backup', {
        destPath: await join(dir, `${base}${now.slice(17, 19)}.db`),
      });
    }
    await invoke('backup_prune', { dir, deviceCode: app.deviceCode, keep: state.keep });
    return info;
  } catch (e) {
    // Nothing was saved: put the old marks back so the warning stays truthful.
    await setSettings(db, {
      last_backup_at: before.last_backup_at ?? '',
      backup_mark: before.backup_mark ?? '',
      backup_sales_count: before.backup_sales_count ?? '0',
    });
    console.error(e);
    throw new BackupError('failed');
  }
}

/** Is the file of the last recorded backup really in the folder? */
async function lastBackupExists(
  app: AppInfo,
  state: { dir: string | null; lastAt: string | null },
): Promise<boolean> {
  if (!state.dir || !state.lastAt) return false;
  const at = state.lastAt;
  const stamp = `${at.slice(0, 10)}_${at.slice(11, 13)}${at.slice(14, 16)}`;
  try {
    const files = await invoke<{ name: string }[]>('backup_list', {
      dir: state.dir,
      deviceCode: app.deviceCode,
    });
    return files.some((f) => f.name.includes(stamp));
  } catch (e) {
    // Cannot look (folder unplugged?): do not start a backup that would fail anyway.
    console.error(e);
    return true;
  }
}

/**
 * Automatic backups: first launch of the day, every 100 sales, and when the app closes.
 * Does nothing when no folder is set or nothing has changed since the last backup.
 */
export async function autoBackup(
  app: AppInfo,
  trigger: 'start' | 'sale' | 'close',
): Promise<boolean> {
  const { db } = app.ctx;
  const raw = await getAllSettings(db);
  const state = parseBackupState(raw);
  if (!state.dir) return false;
  // "Backed up" is noted just before the file is written. If the app was closed half-way
  // (a slow disk at closing time), the note is there but the file is not: check at start.
  const missing = trigger === 'start' && !!state.lastAt && !(await lastBackupExists(app, state));
  if (!missing) {
    if ((await getChangeMark(db)) === (raw.backup_mark ?? '') && state.lastAt) return false;
    if (trigger === 'start' && state.lastAt && dhakaDateOf(state.lastAt) >= todayDhaka())
      return false;
  }
  if (trigger === 'sale') {
    const since = (await countSales(db)) - Number(raw.backup_sales_count ?? 0);
    if (since < SALES_PER_BACKUP) return false;
  }
  await backupNow(app);
  return true;
}

export function validateBackup(path: string): Promise<BackupValidation> {
  return invoke<BackupValidation>('db_validate_backup', { path });
}

/** Replaces all data with the backup. The current data is first saved as pre-restore-*.db. */
export async function restoreBackup(path: string): Promise<string> {
  try {
    return await invoke<string>('db_restore', { path });
  } catch (e) {
    const code = e && typeof e === 'object' && 'code' in e ? String(e.code) : '';
    throw new BackupError(code === 'newer_backup' ? 'newer' : 'damaged');
  }
}

/** Every synced table as CSV inside one ZIP, for the owner's own records. */
export async function exportCsvZip(destPath: string): Promise<BackupInfo> {
  try {
    return await invoke<BackupInfo>('db_export_csv', { destPath, tables: [...SYNCED_TABLES] });
  } catch (e) {
    console.error(e);
    throw e instanceof DbError ? e : new BackupError('failed');
  }
}

/**
 * "অ্যাপ রিসেট": erases everything on this computer and leaves an empty app. Backup files and
 * the cloud copy are not touched. The caller reloads the window afterwards.
 */
export async function resetApp(): Promise<void> {
  await invoke<void>('db_reset');
}
