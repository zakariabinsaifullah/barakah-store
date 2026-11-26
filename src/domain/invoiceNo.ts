/** Invoice numbers: "<device code>-<6 digit counter>", e.g. "A-000123". One counter per device. */

export function formatInvoiceNo(deviceCode: string, counter: number): string {
  if (!Number.isInteger(counter) || counter < 1) throw new Error(`Bad invoice counter: ${counter}`);
  return `${deviceCode}-${String(counter).padStart(6, '0')}`;
}

export function parseInvoiceNo(invoiceNo: string): { deviceCode: string; counter: number } | null {
  const m = /^([A-Za-z]+)-(\d+)$/.exec(invoiceNo);
  return m ? { deviceCode: m[1] as string, counter: Number(m[2]) } : null;
}
