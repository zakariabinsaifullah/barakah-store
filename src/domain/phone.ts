/** Bangladeshi mobile numbers. Stored as 01XXXXXXXXX. */
import { toEnglishDigits } from './digits';

const VALID = /^01[3-9]\d{8}$/;

/** Accepts 01…, +8801…, 8801…, 1… (10 digits), Bangla digits, spaces and dashes. */
export function normalisePhone(input: string): string | null {
  let s = toEnglishDigits(input).replace(/[\s\-().]/g, '');
  if (s.startsWith('+')) s = s.slice(1);
  if (s.startsWith('00880')) s = s.slice(2);
  if (s.startsWith('880')) s = s.slice(2);
  else if (/^1[3-9]\d{8}$/.test(s)) s = `0${s}`;
  return VALID.test(s) ? s : null;
}

export function isValidPhone(input: string): boolean {
  return normalisePhone(input) !== null;
}

/** https://wa.me/8801XXXXXXXXX?text=… — opened by the user, nothing is sent automatically. */
export function whatsappLink(phone: string, text = ''): string | null {
  const p = normalisePhone(phone);
  if (!p) return null;
  const base = `https://wa.me/88${p}`;
  return text ? `${base}?text=${encodeURIComponent(text)}` : base;
}

export function telLink(phone: string): string | null {
  const p = normalisePhone(phone);
  return p ? `tel:+88${p}` : null;
}
