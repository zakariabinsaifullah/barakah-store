/**
 * Spoken words → what to search for (PLAN §21.4). Pure logic.
 *
 * At the counter people say the product with a quantity and filler words around it
 * ("নাপা দুই পাতা দাও"). The search wants only the product, so numbers, units and filler are
 * taken out. This is a trial: the quantity is not used yet, the cashier still types it.
 */
import { toEnglishDigits } from './digits';

const SKIP = new Set(
  [
    // numbers
    'এক',
    'একটা',
    'একটি',
    'দুই',
    'দুইটা',
    'দুটো',
    'দুটি',
    'তিন',
    'তিনটা',
    'চার',
    'চারটা',
    'পাঁচ',
    'পাঁচটা',
    'ছয়',
    'সাত',
    'আট',
    'নয়',
    'দশ',
    'বিশ',
    'পঞ্চাশ',
    'একশ',
    'একশো',
    'আধা',
    'হাফ',
    'দেড়',
    'আড়াই',
    'পোয়া',
    'সোয়া',
    'পৌনে',
    'one',
    'two',
    'three',
    'four',
    'five',
    'six',
    'seven',
    'eight',
    'nine',
    'ten',
    'half',
    // units
    'পাতা',
    'পিস',
    'পিচ',
    'টা',
    'টি',
    'খানা',
    'কেজি',
    'গ্রাম',
    'লিটার',
    'মিলি',
    'বোতল',
    'প্যাকেট',
    'প্যাক',
    'বক্স',
    'ডজন',
    'হালি',
    'বস্তা',
    'টাকা',
    'টাকার',
    'strip',
    'strips',
    'piece',
    'pieces',
    'pcs',
    'kg',
    'gram',
    'grams',
    'litre',
    'liter',
    'ml',
    'bottle',
    'packet',
    'box',
    'taka',
    'tk',
    // filler
    'দাও',
    'দিন',
    'দেন',
    'দিও',
    'দিবেন',
    'লাগবে',
    'চাই',
    'আছে',
    'ভাই',
    'একটু',
    'আর',
    'এবং',
    'ও',
    'please',
    'give',
    'me',
    'and',
  ].map((w) => w.normalize('NFC')),
);

/** The product part of what was said, or '' when nothing but numbers and filler was heard. */
export function spokenProduct(text: string): string {
  return toEnglishDigits(text)
    .normalize('NFC')
    .toLowerCase()
    .replace(/[.,!?।;:"'()]/g, ' ')
    .split(/\s+/)
    .filter((word) => word && !SKIP.has(word) && !/^\d+([./]\d+)?$/.test(word))
    .join(' ');
}
