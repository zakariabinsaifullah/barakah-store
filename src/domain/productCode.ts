/**
 * The shop's own QR code for a product, for goods that have no barcode of their own (most
 * loose medicine and many variety goods). Pure logic.
 *
 * The code holds the product's id, which never changes, so a printed label keeps working
 * after the product is renamed or gets a barcode. Scanned with the helper app or a 2D
 * scanner at the PC, it finds the product just like a barcode does.
 */
const PREFIX = 'BKS-P:';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The text inside a product's QR code. */
export function productQrText(productId: string): string {
  return `${PREFIX}${productId}`;
}

/** The product id in a scanned shop QR code, or null when the text is something else. */
export function productIdFromCode(text: string): string | null {
  const code = text.trim();
  if (code.slice(0, PREFIX.length).toUpperCase() !== PREFIX) return null;
  const id = code.slice(PREFIX.length).toLowerCase();
  return UUID.test(id) ? id : null;
}
