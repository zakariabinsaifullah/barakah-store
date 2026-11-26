/** app_settings: per-device key/value settings. Local only — never synced. */
import type { Db, Stmt } from '@/db/client';
import type { AppSettingRow } from '@/db/schema';

export async function getAllSettings(db: Db): Promise<Record<string, string>> {
  const rows = await db.query<AppSettingRow>('SELECT key, value FROM app_settings');
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export function setSettingStmt(key: string, value: string): Stmt {
  return {
    sql:
      'INSERT INTO app_settings(key, value) VALUES (?, ?) ' +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    params: [key, value],
  };
}

export async function setSettings(db: Db, values: Record<string, string>): Promise<void> {
  await db.batch(Object.entries(values).map(([k, v]) => setSettingStmt(k, v)));
}
