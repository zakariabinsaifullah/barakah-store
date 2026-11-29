/** Optional phone bridge: its settings and the inbox of SMS texts. Local to this computer. */
import type { Db } from '../client';
import { toDhakaIso } from '@/domain/dates';
import { getAllSettings, setSettings } from './settingsRepo';

export interface BridgeSettings {
  enabled: boolean;
  port: number;
  /** Pairing code in the phone's address; changing it un-pairs every phone. */
  token: string;
}

export const DEFAULT_BRIDGE_PORT = 17872;

export async function getBridgeSettings(db: Db): Promise<BridgeSettings> {
  const raw = await getAllSettings(db);
  const port = Number(raw.bridge_port);
  return {
    enabled: raw.bridge_enabled === '1',
    port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_BRIDGE_PORT,
    token: raw.bridge_token ?? '',
  };
}

export async function setBridgeSettings(db: Db, s: BridgeSettings): Promise<void> {
  await setSettings(db, {
    bridge_enabled: s.enabled ? '1' : '0',
    bridge_port: String(s.port),
    bridge_token: s.token,
  });
}

export type InboxStatus = 'new' | 'done' | 'dismissed';

export interface InboxRow {
  id: number;
  sender: string;
  body: string;
  received_at: string;
  status: InboxStatus;
}

/** Adds a message; the same sender and text is kept once. Returns true when it was new. */
export async function addInboxSms(
  db: Db,
  sms: { sender?: string | null; body: string; at?: number | null },
  now: Date = new Date(),
): Promise<boolean> {
  // The phone's own receive time is used when it is believable (not in the future, not
  // ancient); a phone with a wrong clock must not push a message out of sight.
  const at = typeof sms.at === 'number' ? sms.at : null;
  const received =
    at !== null && at <= now.getTime() + 5 * 60_000 && at >= now.getTime() - 30 * 86_400_000
      ? new Date(at)
      : now;
  const body = typeof sms.body === 'string' ? sms.body.trim() : '';
  if (!body) return false;
  const sender = typeof sms.sender === 'string' ? sms.sender.trim() : '';
  const before = await db.query<{ n: number }>(
    'SELECT COUNT(*) AS n FROM bridge_inbox WHERE sender = ? AND body = ?',
    [sender, body],
  );
  if ((before[0]?.n ?? 0) > 0) return false;
  await db.batch([
    {
      sql: 'INSERT OR IGNORE INTO bridge_inbox(sender, body, received_at) VALUES (?, ?, ?)',
      params: [sender, body, toDhakaIso(received)],
    },
  ]);
  return true;
}

export function listInbox(db: Db, status: InboxStatus | 'all' = 'new'): Promise<InboxRow[]> {
  return db.query<InboxRow>(
    `SELECT id, sender, body, received_at, status FROM bridge_inbox
     ${status === 'all' ? '' : 'WHERE status = ?'} ORDER BY received_at DESC, id DESC LIMIT 500`,
    status === 'all' ? [] : [status],
  );
}

export async function countNewInbox(db: Db): Promise<number> {
  const rows = await db.query<{ n: number }>(
    "SELECT COUNT(*) AS n FROM bridge_inbox WHERE status = 'new'",
  );
  return rows[0]?.n ?? 0;
}

export async function setInboxStatus(db: Db, id: number, status: InboxStatus): Promise<void> {
  await db.batch([
    { sql: 'UPDATE bridge_inbox SET status = ? WHERE id = ?', params: [status, id] },
  ]);
}
