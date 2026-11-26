/** Sale arithmetic: line prices, discounts and totals. Integer paisa only. */
import { normaliseNumberText } from './digits';
import type { Split, StockBatch } from './fefo';
import { lineTotal, mulDiv, roundToTaka, toPaisa } from './money';

export interface PricedSplit {
  batchId: string;
  qty: number;
  unitsPerPack: number;
  mrpPerPack: number;
  /** Price before the line discount. */
  gross: number;
  discount: number;
  /** Price after the line discount. */
  lineTotal: number;
  /** What the shop paid for these units. */
  costTotal: number;
}

/**
 * Prices each batch of a line at that batch's own MRP.
 * The line discount is shared between the batches in proportion to their price.
 */
export function priceSplits(splits: readonly Split<StockBatch>[], lineDiscount = 0): PricedSplit[] {
  const gross = splits.map((s) => lineTotal(s.qty, s.batch.mrp_per_pack, s.batch.units_per_pack));
  const grossSum = gross.reduce((a, b) => a + b, 0);
  const discount = Math.min(Math.max(0, lineDiscount), grossSum);
  let discountLeft = discount;
  return splits.map((s, i) => {
    const isLast = i === splits.length - 1;
    const share =
      isLast || grossSum === 0 ? discountLeft : mulDiv(discount, gross[i] as number, grossSum);
    const d = Math.min(share, discountLeft, gross[i] as number);
    discountLeft -= d;
    return {
      batchId: s.batch.batch_id,
      qty: s.qty,
      unitsPerPack: s.batch.units_per_pack,
      mrpPerPack: s.batch.mrp_per_pack,
      gross: gross[i] as number,
      discount: d,
      lineTotal: (gross[i] as number) - d,
      costTotal: mulDiv(s.qty, s.batch.purchase_price_per_pack, s.batch.units_per_pack),
    };
  });
}

/** Discount typed as taka ("50") or percent ("5%", "২.৫%") → paisa. Empty = 0; bad input = null. */
export function parseDiscount(input: string, base: number): number | null {
  const text = normaliseNumberText(input);
  if (!text) return 0;
  if (text.endsWith('%')) {
    const hundredths = toPaisa(text.slice(0, -1)); // 2.5% → 250
    if (hundredths === null || hundredths > 10000) return null;
    return mulDiv(base, hundredths, 10000);
  }
  const paisa = toPaisa(text);
  return paisa === null ? null : Math.min(paisa, base);
}

export interface SaleTotals {
  /** Sum of the lines after their own discounts. */
  subtotal: number;
  discount: number;
  roundOff: number;
  total: number;
}

export function computeTotals(subtotal: number, discount: number, round: boolean): SaleTotals {
  const d = Math.min(Math.max(0, discount), subtotal);
  const net = subtotal - d;
  if (!round) return { subtotal, discount: d, roundOff: 0, total: net };
  const r = roundToTaka(net);
  return { subtotal, discount: d, roundOff: r.roundOff, total: r.total };
}
