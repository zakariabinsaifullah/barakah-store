/** Bangla ↔ English digit helpers. Every number input goes through here. */

export type DigitMode = 'bn' | 'en';

const BN = '০১২৩৪৫৬৭৮৯';

export function toEnglishDigits(input: string): string {
  return input.replace(/[০-৯]/g, (d) => String(BN.indexOf(d)));
}

export function toBanglaDigits(input: string): string {
  return input.replace(/[0-9]/g, (d) => BN[Number(d)] as string);
}

export function withDigits(input: string, mode: DigitMode): string {
  return mode === 'bn' ? toBanglaDigits(input) : toEnglishDigits(input);
}

/** Cleans typed text: English digits, no spaces, no thousands commas, Bangla minus/dot fixed. */
export function normaliseNumberText(input: string): string {
  return toEnglishDigits(input)
    .replace(/[\s\u00a0,৳]/g, '')
    .replace(/[−–]/g, '-')
    .replace(/[।]/g, '.');
}

/** Whole number (quantities, days, counts). Returns null when the text is not a whole number. */
export function parseIntLoose(
  input: string,
  opts: { allowNegative?: boolean } = {},
): number | null {
  const s = normaliseNumberText(input);
  if (!/^-?\d{1,15}$/.test(s)) return null;
  const n = Number(s);
  if (n < 0 && !opts.allowNegative) return null;
  return Object.is(n, -0) ? 0 : n;
}
