/** What the shop already knows about a number, shown before money or load is sent to it. */
import type { Db } from '../client';
import { toDhakaIso } from '@/domain/dates';
import { normalisePhone } from '@/domain/phone';
import { getAllSettings, setSettings } from './settingsRepo';

export interface NumberInfo {
  /** A customer in the list with exactly this mobile number. */
  customerName: string | null;
  /** How many times this service was done for the number before (cancelled ones left out). */
  timesBefore: number;
  /** The same amount sent to the same number in the last ten minutes: probably a repeat by mistake. */
  repeatedJustNow: boolean;
}

const RECENT_MINUTES = 10;

export async function numberInfo(
  db: Db,
  input: { phone: string; amount: number; service: 'recharge' | 'mfs' },
  now: Date = new Date(),
): Promise<NumberInfo> {
  const phone = normalisePhone(input.phone);
  if (!phone) return { customerName: null, timesBefore: 0, repeatedJustNow: false };
  const table = input.service === 'recharge' ? 'recharge_transactions' : 'mfs_transactions';
  const types = input.service === 'recharge' ? "('recharge')" : "('cash_in', 'send_money')";
  const customer = await db.query<{ name: string }>(
    'SELECT name FROM customers WHERE deleted = 0 AND phone = ? ORDER BY is_active DESC LIMIT 1',
    [phone],
  );
  // A reversal row counts as −1, so a cancelled entry is not "done before".
  const sign = 'CASE WHEN void_of IS NULL THEN 1 ELSE -1 END';
  const since = toDhakaIso(new Date(now.getTime() - RECENT_MINUTES * 60_000));
  const rows = await db.query<{ times: number | null; recent: number | null }>(
    `SELECT SUM(${sign}) AS times,
            SUM(CASE WHEN amount = ? AND txn_at >= ? THEN ${sign} ELSE 0 END) AS recent
     FROM ${table} WHERE deleted = 0 AND customer_phone = ? AND txn_type IN ${types}`,
    [input.amount, since, phone],
  );
  return {
    customerName: customer[0]?.name ?? null,
    timesBefore: rows[0]?.times ?? 0,
    repeatedJustNow: (rows[0]?.recent ?? 0) > 0,
  };
}

/** Whether the number is read aloud on the check screen. On until switched off; per computer. */
export async function getSpeakNumbers(db: Db): Promise<boolean> {
  return (await getAllSettings(db)).speak_numbers !== '0';
}

export function setSpeakNumbers(db: Db, on: boolean): Promise<void> {
  return setSettings(db, { speak_numbers: on ? '1' : '0' });
}
