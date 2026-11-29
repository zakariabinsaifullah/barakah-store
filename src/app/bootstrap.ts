import { invoke } from '@tauri-apps/api/core';
import { type DisplaySettings, parseDisplaySettings } from '@/config/settings';
import { tauriDb } from '@/db/client';
import { adoptNewIdentity, ensureDevice } from '@/db/repos/deviceRepo';
import { repairInvoiceCounter } from '@/db/repos/salesRepo';
import { getAllSettings, setSettings } from '@/db/repos/settingsRepo';
import { parsePinState, type PinState } from '@/features/lock/pinState';
import i18n from '@/i18n';
import type { AppInfo } from './appContext';
import { applyDisplaySettings } from './settingsContext';

interface AppPaths {
  data_dir: string;
  db_path: string;
  default_backup_dir: string;
}

export interface Boot {
  app: AppInfo;
  display: DisplaySettings;
  /** False until the first-run setup has been finished. */
  onboarded: boolean;
  pin: PinState | null;
}

/** Runs once before the first screen: settings, language, device identity. */
export async function bootstrap(): Promise<Boot> {
  const db = tauriDb;
  const raw = await getAllSettings(db);
  const display = parseDisplaySettings(raw);
  await i18n.changeLanguage(display.language);
  applyDisplaySettings(display);
  if (raw.join_pending === 'restored') {
    // "Join an existing shop" restored the first computer's backup but did not finish (no
    // internet, app closed). This computer must never run as a copy of the first one, so it
    // gets its own identity now; finishing the join later downloads the rest.
    await adoptNewIdentity(db, i18n.t('app.defaultDeviceName'), 'restored');
    await setSettings(db, { join_pending: 'adopted' });
  }
  const device = await ensureDevice(db, i18n.t('app.defaultDeviceName'));
  // The invoice counter is local-only: make sure it is not behind the sales already saved.
  await repairInvoiceCounter(db, device.deviceCode);
  const paths = await invoke<AppPaths>('app_paths');
  return {
    app: { ctx: device.ctx, deviceCode: device.deviceCode, dataDir: paths.data_dir },
    display,
    onboarded: raw.onboarding_done === '1',
    pin: parsePinState(raw),
  };
}
