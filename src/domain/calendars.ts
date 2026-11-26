/**
 * The other two calendars shown at the top of the app, next to the English (Gregorian) date:
 * the Bangla calendar (বঙ্গাব্দ) and the Hijri calendar. Pure logic.
 */
import { addDays, type Lang, lastDayOfMonth, type Ymd } from './dates';

export interface CalendarDate {
  day: number;
  /** 1–12. */
  month: number;
  year: number;
}

const BANGLA_MONTHS: Record<Lang, string[]> = {
  bn: [
    'বৈশাখ',
    'জ্যৈষ্ঠ',
    'আষাঢ়',
    'শ্রাবণ',
    'ভাদ্র',
    'আশ্বিন',
    'কার্তিক',
    'অগ্রহায়ণ',
    'পৌষ',
    'মাঘ',
    'ফাল্গুন',
    'চৈত্র',
  ],
  en: [
    'Boishakh',
    'Joishtho',
    'Ashar',
    'Srabon',
    'Bhadro',
    'Ashwin',
    'Kartik',
    'Ogrohayon',
    'Poush',
    'Magh',
    'Falgun',
    'Choitro',
  ],
};

const HIJRI_MONTHS: Record<Lang, string[]> = {
  bn: [
    'মুহাররম',
    'সফর',
    'রবিউল আউয়াল',
    'রবিউস সানি',
    'জমাদিউল আউয়াল',
    'জমাদিউস সানি',
    'রজব',
    'শাবান',
    'রমজান',
    'শাওয়াল',
    'জিলকদ',
    'জিলহজ',
  ],
  en: [
    'Muharram',
    'Safar',
    "Rabi' al-Awwal",
    "Rabi' al-Thani",
    'Jumada al-Awwal',
    'Jumada al-Thani',
    'Rajab',
    "Sha'ban",
    'Ramadan',
    'Shawwal',
    "Dhu al-Qi'dah",
    'Dhu al-Hijjah',
  ],
};

export const banglaMonthName = (month: number, lang: Lang) => BANGLA_MONTHS[lang][month - 1] ?? '';
export const hijriMonthName = (month: number, lang: Lang) => HIJRI_MONTHS[lang][month - 1] ?? '';

/**
 * Bangla calendar as used in Bangladesh since 2019: the year starts on 14 April; বৈশাখ–আশ্বিন
 * have 31 days, কার্তিক–মাঘ and চৈত্র 30, ফাল্গুন 29 (30 when that February is in a leap year).
 * So 16 December is always ১ পৌষ and 21 February always ৮ ফাল্গুন.
 */
export function banglaDate(ymd: Ymd): CalendarDate {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  // The Bangla year that contains this day began on 14 April of `start`.
  const start = m > 4 || (m === 4 && d >= 14) ? y : y - 1;
  const leapFalgun = lastDayOfMonth(start + 1, 2) === 29;
  const lengths = [31, 31, 31, 31, 31, 31, 30, 30, 30, 30, leapFalgun ? 30 : 29, 30];
  let left = Math.round((Date.parse(`${ymd}T00:00:00Z`) - Date.UTC(start, 3, 14)) / 86_400_000);
  let month = 0;
  while (left >= (lengths[month] as number)) {
    left -= lengths[month] as number;
    month += 1;
  }
  return { day: left + 1, month: month + 1, year: start - 593 };
}

/**
 * Hijri date by the Umm al-Qura calendar. The moon is sighted locally in Bangladesh, so the
 * real date is often a day behind: `offsetDays` (set in Settings) moves it to match.
 */
export function hijriDate(ymd: Ymd, offsetDays = 0): CalendarDate {
  const at = new Date(`${addDays(ymd, offsetDays)}T12:00:00Z`);
  const parts = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', {
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { day: get('day'), month: get('month'), year: get('year') };
}
