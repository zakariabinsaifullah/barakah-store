/**
 * One summary notification a day, at the chosen time (default 09:00 Asia/Dhaka).
 * Checked when the app starts and every 15 minutes while it runs. Never more than one a day.
 */
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification';
import type { AppInfo } from '@/app/appContext';
import { parseBackupState } from '@/backup/backup';
import { listDismissed, loadAlertFacts } from '@/db/repos/alertsRepo';
import { getAllSettings, setSettings } from '@/db/repos/settingsRepo';
import { type AlertKind, buildAlerts, groupAlerts } from '@/domain/alerts';
import { toDhakaIso, todayDhaka, weekdayOf } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { parseDisplaySettings } from '@/config/settings';
import i18n from '@/i18n';

export const DEFAULT_NOTIFY_TIME = '09:00';
export const CHECK_EVERY_MS = 15 * 60_000;

export interface NotifySettings {
  enabled: boolean;
  /** "HH:MM" in Dhaka time. */
  time: string;
}

export function parseNotifySettings(raw: Record<string, string | undefined>): NotifySettings {
  return {
    enabled: raw.notify_enabled !== '0',
    time: /^\d{2}:\d{2}$/.test(raw.alert_notify_time ?? '')
      ? (raw.alert_notify_time as string)
      : DEFAULT_NOTIFY_TIME,
  };
}

/** "আজ: ৩টি পণ্যের মেয়াদ ৭ দিনে শেষ, ৫ জনের বাকি দেওয়ার দিন, …" */
export function summaryText(
  counts: Partial<Record<AlertKind, number>>,
  digits: 'bn' | 'en',
): string {
  const parts = (Object.entries(counts) as [AlertKind, number][])
    .filter(([, n]) => n > 0)
    .map(([kind, n]) => i18n.t(`alerts.summary.${kind}`, { count: withDigits(String(n), digits) }));
  return parts.join(', ');
}

/** Sends today's summary if it is time and it has not been sent yet. Returns true when sent. */
export async function maybeNotify(app: AppInfo): Promise<boolean> {
  const { db } = app.ctx;
  const raw = await getAllSettings(db);
  const { enabled, time } = parseNotifySettings(raw);
  const today = todayDhaka();
  if (!enabled || raw.last_notified_date === today) return false;
  if (toDhakaIso(app.ctx.now()).slice(11, 16) < time) return false;

  const facts = await loadAlertFacts(db, today, parseBackupState(raw).stale);
  const groups = groupAlerts(
    buildAlerts(facts, today, weekdayOf(today)),
    await listDismissed(db, today),
  );
  // Nothing to say today: stay quiet, and do not check again until tomorrow.
  await setSettings(db, { last_notified_date: today });
  if (groups.length === 0) return false;

  let granted = await isPermissionGranted();
  if (!granted) granted = (await requestPermission()) === 'granted';
  if (!granted) return false;
  const counts = Object.fromEntries(groups.map((g) => [g.kind, g.items.length]));
  sendNotification({
    title: i18n.t('alerts.notifyTitle'),
    body: summaryText(counts, parseDisplaySettings(raw).digits),
  });
  return true;
}
