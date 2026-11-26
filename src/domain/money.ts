/** Money is always integer paisa. This is the only place money is parsed or formatted. */
import { type DigitMode, normaliseNumberText, withDigits } from './digits';

function assertInt(n: number, name: string): void {
  if (!Number.isSafeInteger(n)) throw new Error(`${name} must be a safe integer, got ${n}`);
}

/**
 * Parses typed taka ("১২.৫০", "1,200", "12.5") into paisa.
 * Returns null for anything that is not a valid amount (more than 2 decimals, letters, empty).
 */
export function toPaisa(input: string, opts: { allowNegative?: boolean } = {}): number | null {
  const s = normaliseNumberText(input);
  const m = /^(-?)(\d{0,13})(?:\.(\d{0,2}))?$/.exec(s);
  if (!m) return null;
  const [, sign, whole = '', frac = ''] = m;
  if (whole === '' && frac === '') return null;
  const paisa = Number(whole || '0') * 100 + Number(frac.padEnd(2, '0') || '0');
  if (!Number.isSafeInteger(paisa)) return null;
  if (sign === '-') {
    if (!opts.allowNegative) return null;
    return paisa === 0 ? 0 : -paisa;
  }
  return paisa;
}

/** Bangladeshi lakh grouping: 12345678 → "1,23,45,678". */
function groupLakh(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${rest},${last3}`;
}

/** "৳১,২৩,৪৫৬.৫০"; whole taka hides the decimals. */
export function formatTaka(
  paisa: number,
  digits: DigitMode = 'bn',
  opts: { symbol?: boolean } = {},
): string {
  assertInt(paisa, 'paisa');
  const abs = Math.abs(paisa);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  let out = groupLakh(String(whole));
  if (frac !== 0) out += `.${String(frac).padStart(2, '0')}`;
  out = withDigits(out, digits);
  const symbol = opts.symbol === false ? '' : '৳';
  return `${paisa < 0 ? '-' : ''}${symbol}${out}`;
}

/** Plain text for putting an amount back into an input box: 1250 → "12.50", 1200 → "12". */
export function paisaToInput(paisa: number, digits: DigitMode = 'en'): string {
  assertInt(paisa, 'paisa');
  const abs = Math.abs(paisa);
  const frac = abs % 100;
  const text = `${paisa < 0 ? '-' : ''}${Math.floor(abs / 100)}${
    frac ? `.${String(frac).padStart(2, '0')}` : ''
  }`;
  return withDigits(text, digits);
}

/** round(a × b ÷ c) using integers only; halves round up (away from zero for negatives). */
export function mulDiv(a: number, b: number, c: number): number {
  assertInt(a, 'a');
  assertInt(b, 'b');
  assertInt(c, 'c');
  if (c <= 0) throw new Error('mulDiv: divisor must be positive');
  const n = BigInt(a) * BigInt(b);
  const neg = n < 0n;
  const abs = neg ? -n : n;
  const d = BigInt(c);
  let q = abs / d;
  if ((abs % d) * 2n >= d) q += 1n;
  const result = Number(neg ? -q : q);
  assertInt(result, 'result');
  return result === 0 ? 0 : result;
}

/** Line total for loose sales: qty (base units) × MRP per pack ÷ units per pack. */
export function lineTotal(qty: number, mrpPerPack: number, unitsPerPack: number): number {
  return mulDiv(qty, mrpPerPack, unitsPerPack);
}

/** Rounds a total to the nearest whole taka. `roundOff` is what was added (can be negative). */
export function roundToTaka(paisa: number): { total: number; roundOff: number } {
  const total = mulDiv(paisa, 1, 100) * 100;
  return { total, roundOff: total - paisa };
}
