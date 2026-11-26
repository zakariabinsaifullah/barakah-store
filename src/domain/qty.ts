/** Quantities are integer base units (e.g. tablets). Display only happens here. */
import { type DigitMode, withDigits } from './digits';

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
