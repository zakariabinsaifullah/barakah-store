/** Showing and reading out a mobile number so a wrong digit is caught before money moves. Pure. */
import type { Lang } from './dates';

/** 01712345678 → ["017", "1234", "5678"]: short groups are far easier to compare by eye. */
export function groupNumber(phone: string): string[] {
  const digits = phone.replace(/\D/g, '');
  const groups = [digits.slice(0, 3), digits.slice(3, 7), digits.slice(7)];
  return groups.filter(Boolean);
}

const WORDS: Record<Lang, string[]> = {
  bn: ['শূন্য', 'এক', 'দুই', 'তিন', 'চার', 'পাঁচ', 'ছয়', 'সাত', 'আট', 'নয়'],
  en: ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'],
};

/** The number as spoken words, digit by digit, with a pause between the groups. */
export function spokenNumber(phone: string, lang: Lang): string {
  return groupNumber(phone)
    .map((group) => [...group].map((d) => WORDS[lang][Number(d)]).join(' '))
    .join(', ');
}

/** The last four digits, which the shopkeeper types again for a number never used before. */
export const lastFour = (phone: string) => phone.replace(/\D/g, '').slice(-4);
