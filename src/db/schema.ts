/** TypeScript row types mirroring the SQL schema. Money = paisa, quantity = base units. */

export interface SyncCols {
  id: string;
  created_at: string;
  updated_at: string;
  hlc: string;
  device_id: string;
  deleted: 0 | 1;
}

export interface AppSettingRow {
  key: string;
  value: string;
}

export interface SyncOutboxRow {
  seq: number;
  tbl: string;
  row_id: string;
  queued_at: string;
  attempts: number;
  last_error: string | null;
}

export interface ShopProfileRow extends SyncCols {
  name: string;
  owner_name: string | null;
  phone: string | null;
  address: string | null;
  drug_license_no: string | null;
  trade_license_no: string | null;
  memo_footer: string | null;
}

export interface DeviceRow extends SyncCols {
  code: string;
  name: string;
  last_seen_at: string | null;
}

export type CompanyKind = 'pharma' | 'fmcg' | 'distributor' | 'other';

export interface CompanyRow extends SyncCols {
  name: string;
  name_bn: string | null;
  kind: CompanyKind;
  phone: string | null;
  address: string | null;
  note: string | null;
  is_active: 0 | 1;
  search_text: string;
  /** Set for a mobile-banking distributor: 'bkash' | 'nagad' | 'rocket' | 'other'. */
  mfs_provider: string | null;
  /** Set for a recharge (Flexiload) distributor: 'gp' | 'robi' | 'airtel' | … */
  recharge_operator: string | null;
}

export interface SrRow extends SyncCols {
  company_id: string;
  name: string;
  phone: string | null;
  phone2: string | null;
  /** JSON array of weekday numbers (JS getDay: 0 = Sunday … 6 = Saturday). */
  visit_days: string;
  visit_note: string | null;
  note: string | null;
  is_active: 0 | 1;
}

export type ProductKind = 'medicine' | 'variety';

export interface ProductRow extends SyncCols {
  kind: ProductKind;
  name: string;
  name_bn: string | null;
  company_id: string | null;
  generic_name: string | null;
  strength: string | null;
  dosage_form: string | null;
  /** Medicine only: what it is used for, e.g. "জ্বর, ব্যথা". */
  indication: string | null;
  category: string | null;
  base_unit: string;
  pack_unit: string | null;
  units_per_pack: number;
  mrp_per_pack: number;
  purchase_price_per_pack: number | null;
  /** Paisa for ONE base unit sold loose; null = pack price ÷ units per pack. */
  loose_price: number | null;
  reorder_level: number;
  track_expiry: 0 | 1;
  allow_loose_sale: 0 | 1;
  rx_required: 0 | 1;
  rack: string | null;
  barcode: string | null;
  is_active: 0 | 1;
  note: string | null;
  search_text: string;
}

export type MovementType =
  | 'opening'
  | 'purchase'
  | 'sale'
  | 'sale_void'
  | 'customer_return'
  | 'supplier_return'
  | 'expired_writeoff'
  | 'damage'
  | 'adjustment';

/** One row of v_batch_stock plus when the batch arrived. */
export interface BatchStockRow {
  batch_id: string;
  product_id: string;
  batch_no: string | null;
  expiry_date: string | null;
  units_per_pack: number;
  mrp_per_pack: number;
  purchase_price_per_pack: number;
  qty: number;
  received_at: string;
}

export interface CustomerRow extends SyncCols {
  name: string;
  phone: string | null;
  village: string | null;
  address: string | null;
  father_or_ref: string | null;
  credit_limit: number | null;
  note: string | null;
  is_active: 0 | 1;
  is_vip: 0 | 1;
  search_text: string;
}

export type PaymentMethod = 'cash' | 'bkash' | 'nagad' | 'rocket' | 'card' | 'other';

export interface SaleRow extends SyncCols {
  invoice_no: string;
  customer_id: string | null;
  sold_at: string;
  subtotal: number;
  discount: number;
  round_off: number;
  total: number;
  paid: number;
  due: number;
  payment_method: PaymentMethod;
  status: 'completed' | 'void';
  void_reason: string | null;
  note: string | null;
}

export interface SaleItemRow extends SyncCols {
  sale_id: string;
  product_id: string;
  batch_id: string;
  qty: number;
  units_per_pack: number;
  mrp_per_pack: number;
  line_total: number;
  line_discount: number;
  cost_total: number;
}

export type LedgerEntryType =
  'opening' | 'sale_due' | 'payment' | 'sale_void' | 'return_credit' | 'adjustment';

export interface CustomerLedgerRow extends SyncCols {
  customer_id: string;
  entry_type: LedgerEntryType;
  /** Paisa. Positive = the customer owes more. */
  amount: number;
  method: string | null;
  ref_type: string | null;
  ref_id: string | null;
  entry_at: string;
  note: string | null;
}

export interface DuePromiseRow extends SyncCols {
  customer_id: string;
  promised_date: string;
  /** Paisa; null = the whole due. */
  amount: number | null;
  status: 'pending' | 'kept' | 'missed' | 'cancelled';
  note: string | null;
}

export interface PurchaseRow extends SyncCols {
  company_id: string;
  sr_id: string | null;
  supplier_invoice_no: string | null;
  purchased_at: string;
  subtotal: number;
  discount: number;
  total: number;
  paid: number;
  due: number;
  status: 'completed' | 'void';
  note: string | null;
}

export interface PurchaseItemRow extends SyncCols {
  purchase_id: string;
  product_id: string;
  batch_id: string;
  /** Base units bought. */
  qty: number;
  /** Base units given free by the company. */
  free_qty: number;
  purchase_price_per_pack: number;
  line_total: number;
}

export type SupplierEntryType =
  'opening' | 'purchase_due' | 'payment' | 'return_credit' | 'purchase_void' | 'adjustment';

export interface SupplierLedgerRow extends SyncCols {
  company_id: string;
  entry_type: SupplierEntryType;
  /** Paisa. Positive = the shop owes the company more. */
  amount: number;
  method: string | null;
  ref_type: string | null;
  ref_id: string | null;
  entry_at: string;
  note: string | null;
}
