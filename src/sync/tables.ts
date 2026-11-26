/** Every table that syncs between devices. Repositories, backup and sync all read this list. */
export const SYNCED_TABLES = [
  'shop_profile',
  'devices',
  'companies',
  'srs',
  'products',
  'batches',
  'stock_movements',
  'customers',
  'sales',
  'sale_items',
  'customer_ledger',
  'due_promises',
  'purchases',
  'purchase_items',
  'supplier_ledger',
  'cash_entries',
  'licenses',
] as const;

export type SyncedTable = (typeof SYNCED_TABLES)[number];

/** Ledgers: rows are only ever added. Corrections are new rows. */
export const APPEND_ONLY_TABLES: readonly SyncedTable[] = [
  'stock_movements',
  'customer_ledger',
  'supplier_ledger',
];

export function isSyncedTable(name: string): name is SyncedTable {
  return (SYNCED_TABLES as readonly string[]).includes(name);
}
