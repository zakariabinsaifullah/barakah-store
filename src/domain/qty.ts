/** Quantities are integer base units (e.g. tablets). Display only happens here. */
import { type DigitMode, normaliseNumberText, withDigits } from './digits';

/** Goods sold by weight or volume: kept in the small unit, priced and bought in the big one. */
export const MEASURED_UNITS: readonly string[] = ['gm', 'ml'];

export interface QtyUnits {
  unitsPerPack: number;
  /** Already-translated label of the smallest unit, e.g. "পিস". */
  baseLabel: string;
  /** Already-translated label of the pack, e.g. "পাতা". Empty/null when sold only loose. */
  packLabel?: string | null;
}

/** 53 tablets, 10 per strip → "৫ পাতা ৩ পিস". No pack → "১২ পিস". */
export function formatQty(qty: number, units: QtyUnits, digits: DigitMode = 'bn'): string {
  if (!Number.isSafeInteger(qty)) throw new Error(`qty must be an integer, got ${qty}`);
  const sign = qty < 0 ? '-' : '';
  const abs = Math.abs(qty);
  const { unitsPerPack, baseLabel, packLabel } = units;
  let text: string;
  if (unitsPerPack > 1 && packLabel) {
    const packs = Math.floor(abs / unitsPerPack);
    const loose = abs % unitsPerPack;
    if (packs === 0) text = `${loose} ${baseLabel}`;
    else if (loose === 0) text = `${packs} ${packLabel}`;
    else text = `${packs} ${packLabel} ${loose} ${baseLabel}`;
  } else {
    text = `${abs} ${baseLabel}`;
  }
  return sign + withDigits(text, digits);
}

/** Packs + loose pieces typed at the counter → base units. */
export function toBaseUnits(packs: number, loose: number, unitsPerPack: number): number {
  return packs * unitsPerPack + loose;
}

/**
 * A quantity typed at the counter → base units, or null when it is not a usable amount.
 * `perUnit` is how many base units one of the typed unit holds (1 when typing base units).
 * A part of a pack may be typed as a decimal: "1.5" kg of a product kept in grams (1000 to
 * the kg) is 1500, "0.05" is 50. It must come out as whole base units: "0.33" strip of 10
 * tablets is refused. Whole-number arithmetic only; Bangla and English digits both work.
 */
export function parseQty(input: string, perUnit = 1): number | null {
  const text = normaliseNumberText(input);
  const m = /^(\d{0,9})(?:\.(\d{1,4}))?$/.exec(text);
  if (!m || (!m[1] && !m[2])) return null;
  const whole = Number(m[1] || '0');
  const fraction = m[2] ?? '';
  const scale = 10 ** fraction.length;
  const parts = Number(fraction || '0') * perUnit;
  if (parts % scale !== 0) return null;
  const qty = whole * perUnit + parts / scale;
  return Number.isSafeInteger(qty) && qty > 0 ? qty : null;
}
