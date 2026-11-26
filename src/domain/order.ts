/** SR order list: how much of a product to order when it is at or below its reorder level. */

/**
 * Suggested order in base units: enough to reach twice the reorder level, at least one pack,
 * rounded up to whole packs. Returns 0 when the product does not need ordering.
 */
export function suggestOrderQty(stock: number, reorderLevel: number, unitsPerPack: number): number {
  const needsOrder = stock <= 0 || (reorderLevel > 0 && stock <= reorderLevel);
  if (!needsOrder) return 0;
  const pack = Math.max(1, unitsPerPack);
  const wanted = Math.max(reorderLevel * 2 - stock, pack);
  return Math.ceil(wanted / pack) * pack;
}
