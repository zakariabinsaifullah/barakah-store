/**
 * The shop's day is always Asia/Dhaka (UTC+6, no daylight saving), whatever the PC timezone is.
 * Calendar dates are "YYYY-MM-DD" strings; timestamps are ISO-8601 with the +06:00 offset,
 * so plain string comparison sorts them correctly.
 */
import { type DigitMode, toEnglishDigits, withDigits } from './digits';

export type Ymd = string;
export type Lang = 'bn' | 'en';

const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const MONTHS_BN = [
  'জানুয়ারি',
  'ফেব্রুয়ারি',
  'মার্চ',
  'এপ্রিল',
  'মে',
  'জুন',
  'জুলাই',
  'আগস্ট',
  'সেপ্টেম্বর',
  'অক্টোবর',
  'নভেম্বর',
  'ডিসেম্বর',
];
const MONTHS_EN = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const MONTHS_EN_FULL = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** Full month name for calendars: month is 1–12. */
export function monthName(month: number, lang: Lang): string {
  return (lang === 'bn' ? MONTHS_BN : MONTHS_EN_FULL)[month - 1] ?? '';
}

/** Weekday numbers follow JS getDay(): 0 = Sunday … 6 = Saturday. The week starts on Saturday. */
export const WEEK_ORDER = [6, 0, 1, 2, 3, 4, 5] as const;

const pad = (n: number, len = 2) => String(n).padStart(len, '0');

/** Timestamp in Dhaka time, e.g. "2026-11-26T14:05:09.123+06:00". */
export function toDhakaIso(date: Date = new Date()): string {
  const d = new Date(date.getTime() + DHAKA_OFFSET_MS);
  return (
    `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}` +
    `.${pad(d.getUTCMilliseconds(), 3)}+06:00`
  );
}

/** Today's calendar date in Dhaka. */
export function todayDhaka(date: Date = new Date()): Ymd {
  return toDhakaIso(date).slice(0, 10);
}

/** Dhaka calendar date of any ISO timestamp. */
export function dhakaDateOf(iso: string): Ymd {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) throw new Error(`Bad timestamp: ${iso}`);
  return todayDhaka(new Date(t));
}

export function isValidYmd(ymd: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= lastDayOfMonth(y, mo);
}

export function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function ymdToUtc(ymd: Ymd): number {
  if (!isValidYmd(ymd)) throw new Error(`Bad date: ${ymd}`);
  return Date.parse(`${ymd}T00:00:00Z`);
}

export function addDays(ymd: Ymd, days: number): Ymd {
  return new Date(ymdToUtc(ymd) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: Ymd, to: Ymd): number {
  return Math.round((ymdToUtc(to) - ymdToUtc(from)) / DAY_MS);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayOf(ymd: Ymd): number {
  return new Date(ymdToUtc(ymd)).getUTCDay();
}

/**
 * Expiry as typed by the owner. Accepts Bangla or English digits and:
 * "MM/YYYY" or "MM/YY" → last day of that month; "YYYY-MM-DD"; "DD/MM/YYYY".
 * Returns null when it is not a real date.
 */
export function parseExpiryInput(input: string): Ymd | null {
  const s = toEnglishDigits(input)
    .trim()
    .replace(/[.\s]+/g, '/')
    .replace(/-/g, '/');
  let m = /^(\d{1,2})\/(\d{4}|\d{2})$/.exec(s);
  if (m) {
    const month = Number(m[1]);
    const year = m[2]!.length === 2 ? 2000 + Number(m[2]) : Number(m[2]);
    if (month < 1 || month > 12) return null;
    return `${pad(year, 4)}-${pad(month)}-${pad(lastDayOfMonth(year, month))}`;
  }
  m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(s);
  if (m) {
    const ymd = `${m[1]}-${pad(Number(m[2]))}-${pad(Number(m[3]))}`;
    return isValidYmd(ymd) ? ymd : null;
  }
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) {
    const ymd = `${m[3]}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`;
    return isValidYmd(ymd) ? ymd : null;
  }
  return null;
}

/** "২৬ নভেম্বর ২০২৬" / "26 Nov 2026". */
export function formatDate(ymd: Ymd, lang: Lang = 'bn', digits: DigitMode = lang): string {
  if (!isValidYmd(ymd)) return ymd;
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  const month = (lang === 'bn' ? MONTHS_BN : MONTHS_EN)[m - 1];
  return withDigits(`${d} ${month} ${y}`, digits);
}

/** Expiry shown the way it is printed on the pack: "০৮/২০২৭". */
export function formatMonthYear(ymd: Ymd, digits: DigitMode = 'bn'): string {
  if (!isValidYmd(ymd)) return ymd;
  return withDigits(`${ymd.slice(5, 7)}/${ymd.slice(0, 4)}`, digits);
}
