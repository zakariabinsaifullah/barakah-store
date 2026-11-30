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
 *
 * `loosePrice` (paisa for one base unit) is the product's own price for a single piece.
 * When it is set, whole packs are charged at the pack price and only the pieces left over
 * are charged at the piece price: 14 pieces of a packet of 12 = one packet + 2 single pieces.
 */
export function priceSplits(
  splits: readonly Split<StockBatch>[],
  lineDiscount = 0,
  loosePrice: number | null = null,
  /** "Sold by money": the line is charged exactly this, whatever the weight came to. */
  fixedGross: number | null = null,
): PricedSplit[] {
  // How many units of each split are single pieces (taken from the last batches).
  const loose = splits.map(() => 0);
  const perPack = splits[0]?.batch.units_per_pack ?? 1;
  if (loosePrice !== null && loosePrice > 0 && perPack > 1) {
    let left = splits.reduce((n, s) => n + s.qty, 0) % perPack;
    for (let i = splits.length - 1; i >= 0 && left > 0; i -= 1) {
      const take = Math.min(left, (splits[i] as Split<StockBatch>).qty);
      loose[i] = take;
      left -= take;
    }
  }
  const gross = splits.map(
    (s, i) =>
      lineTotal(s.qty - (loose[i] as number), s.batch.mrp_per_pack, s.batch.units_per_pack) +
      (loose[i] as number) * (loosePrice ?? 0),
  );
  const priceSum = gross.reduce((a, b) => a + b, 0);
  if (fixedGross !== null && priceSum > 0) {
    // Share the money between the batches in proportion; the last one takes what is left.
    let left = fixedGross;
    for (let i = 0; i < gross.length; i += 1) {
      const part = i === gross.length - 1 ? left : mulDiv(fixedGross, gross[i] as number, priceSum);
      gross[i] = part;
      left -= part;
    }
  }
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

/**
 * "৳20 worth": how many base units a sum of money buys.
 *  - goods kept by weight or volume (`measured`): rounded UP to the next gram or ml, and the
 *    line is then charged exactly the money, so the customer is never short;
 *  - goods counted in pieces: as many whole pieces as the money pays for (whole packs at the
 *    pack price first, then single pieces), charged at their own price.
 */
export function qtyForAmount(
  amount: number,
  price: {
    mrpPerPack: number;
    unitsPerPack: number;
    measured: boolean;
    loosePrice?: number | null;
  },
): number {
  const { mrpPerPack, unitsPerPack, measured, loosePrice } = price;
  if (!Number.isSafeInteger(amount) || amount <= 0 || mrpPerPack <= 0) return 0;
  if (measured) return Math.ceil((amount * unitsPerPack) / mrpPerPack);
  if (loosePrice && loosePrice > 0 && unitsPerPack > 1) {
    const packs = Math.floor(amount / mrpPerPack);
    const pieces = Math.floor((amount - packs * mrpPerPack) / loosePrice);
    return packs * unitsPerPack + Math.min(pieces, unitsPerPack - 1);
  }
  return Math.floor((amount * unitsPerPack) / mrpPerPack);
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
