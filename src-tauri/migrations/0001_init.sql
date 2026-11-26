-- ───────── local-only tables (NOT synced) ─────────
CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);

CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- keys: device_id, device_code, language, font, font_size, digits, backup_dir, backup_keep,
--       pin_hash, pin_salt, expiry_warn_days, alert_notify_time, firebase_config, sync_enabled,
--       last_backup_at, last_sync_at, onboarding_done, invoice_round_to_taka
-- app_settings is per device and is NEVER synced: each PC keeps its own language, font, PIN,
-- backup folder, WhatsApp template and POS switches. Shop-wide data that must match on every
-- device (name, address, licence numbers, memo footer) lives in the synced shop_profile row.

CREATE TABLE sync_outbox (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  tbl        TEXT NOT NULL,
  row_id     TEXT NOT NULL,
  queued_at  TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);
CREATE UNIQUE INDEX ux_outbox_row ON sync_outbox(tbl, row_id);  -- coalesce repeated edits

CREATE TABLE sync_state (key TEXT PRIMARY KEY, value TEXT);      -- pull_cursor, quota counters
CREATE TABLE dismissed_alerts (alert_key TEXT PRIMARY KEY, until_date TEXT NOT NULL);
CREATE TABLE invoice_counters (device_code TEXT PRIMARY KEY, last_no INTEGER NOT NULL);

-- ───────── synced tables ─────────
-- (each includes: id, created_at, updated_at, hlc, device_id, deleted — shown once as SYNC_COLS)

CREATE TABLE shop_profile (            -- single row, id = 'shop'
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL, owner_name TEXT, phone TEXT, address TEXT,
  drug_license_no TEXT, trade_license_no TEXT, memo_footer TEXT
);

CREATE TABLE devices (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  code TEXT NOT NULL,          -- 'A','B','C' … used in invoice numbers
  name TEXT NOT NULL,          -- "দোকানের পিসি", "বাসার ল্যাপটপ"
  last_seen_at TEXT
);

CREATE TABLE companies (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL, name_bn TEXT, kind TEXT NOT NULL DEFAULT 'pharma'
    CHECK (kind IN ('pharma','fmcg','distributor','other')),
  phone TEXT, address TEXT, note TEXT, is_active INTEGER NOT NULL DEFAULT 1,
  search_text TEXT NOT NULL DEFAULT ''
);

CREATE TABLE srs (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  company_id TEXT NOT NULL, name TEXT NOT NULL, phone TEXT, phone2 TEXT,
  visit_days TEXT NOT NULL DEFAULT '[]',   -- JSON array of weekday numbers, 6=Sat,0=Sun,…,5=Fri (JS getDay)
  visit_note TEXT,                          -- "প্রতি ১৫ দিনে একবার" etc.
  note TEXT, is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE products (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL CHECK (kind IN ('medicine','variety')),
  name TEXT NOT NULL,              -- brand/trade name as printed, e.g. "Napa"
  name_bn TEXT,                    -- optional Bangla name, e.g. "নাপা"
  company_id TEXT,
  generic_name TEXT,               -- medicine only, e.g. "Paracetamol"
  strength TEXT,                   -- "500 mg", "120 mg/5 ml"
  dosage_form TEXT,                -- tablet|capsule|syrup|suspension|injection|drop|cream|ointment|inhaler|powder|other
  category TEXT,                   -- variety only: free text ("বিস্কুট", "কসমেটিক্স") with autocomplete
  base_unit TEXT NOT NULL,         -- pcs|ml|gm|bottle|packet|tube|piece …  (smallest unit sold)
  pack_unit TEXT,                  -- strip|box|bottle|carton  (NULL if sold only as base unit)
  units_per_pack INTEGER NOT NULL DEFAULT 1 CHECK (units_per_pack >= 1),
  mrp_per_pack INTEGER NOT NULL,   -- paisa; current default MRP (batches may override)
  purchase_price_per_pack INTEGER, -- paisa; default cost
  reorder_level INTEGER NOT NULL DEFAULT 0,   -- base units; 0 = no low-stock alert
  track_expiry INTEGER NOT NULL DEFAULT 1,    -- default 1 for medicine, 0 for variety
  allow_loose_sale INTEGER NOT NULL DEFAULT 1,-- can sell single tablets from a strip
  rx_required INTEGER NOT NULL DEFAULT 0,     -- prescription required (show badge at POS)
  rack TEXT,                       -- "তাক ৩ / বাম"
  barcode TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  search_text TEXT NOT NULL DEFAULT ''
);
CREATE INDEX ix_products_search  ON products(search_text);
CREATE INDEX ix_products_generic ON products(generic_name, strength, dosage_form);
CREATE INDEX ix_products_company ON products(company_id);

CREATE TABLE batches (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  product_id TEXT NOT NULL,
  batch_no TEXT,                   -- may be blank for variety goods
  expiry_date TEXT,                -- YYYY-MM-DD; NULL when product.track_expiry = 0
  units_per_pack INTEGER NOT NULL, -- snapshot at receipt
  mrp_per_pack INTEGER NOT NULL,   -- snapshot (MRP changes over time)
  purchase_price_per_pack INTEGER NOT NULL DEFAULT 0,
  received_at TEXT NOT NULL,
  purchase_id TEXT                 -- NULL for opening stock
);
CREATE INDEX ix_batches_product ON batches(product_id, expiry_date);

CREATE TABLE stock_movements (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  batch_id TEXT NOT NULL, product_id TEXT NOT NULL,
  qty INTEGER NOT NULL,            -- signed base units: + in, − out
  type TEXT NOT NULL CHECK (type IN
    ('opening','purchase','sale','sale_void','customer_return','supplier_return',
     'expired_writeoff','damage','adjustment')),
  ref_type TEXT, ref_id TEXT,      -- e.g. 'sale', <sale id>
  moved_at TEXT NOT NULL, note TEXT
);
CREATE INDEX ix_mov_batch   ON stock_movements(batch_id);
CREATE INDEX ix_mov_product ON stock_movements(product_id, moved_at);
CREATE INDEX ix_mov_ref     ON stock_movements(ref_type, ref_id);

CREATE TABLE customers (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL, phone TEXT, village TEXT, address TEXT,
  father_or_ref TEXT,              -- "করিম মিয়ার ছেলে" — villages identify people this way
  credit_limit INTEGER,            -- paisa; NULL = no limit
  note TEXT, is_active INTEGER NOT NULL DEFAULT 1,
  search_text TEXT NOT NULL DEFAULT ''
);
CREATE INDEX ix_customers_search ON customers(search_text);
CREATE INDEX ix_customers_phone  ON customers(phone);

CREATE TABLE sales (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  invoice_no TEXT NOT NULL,        -- "A-000123"
  customer_id TEXT,                -- NULL = walk-in (নগদ গ্রাহক)
  sold_at TEXT NOT NULL,
  subtotal INTEGER NOT NULL, discount INTEGER NOT NULL DEFAULT 0, round_off INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL, paid INTEGER NOT NULL, due INTEGER NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash','bkash','nagad','rocket','card','other')),
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','void')),
  void_reason TEXT, note TEXT
);
CREATE INDEX ix_sales_date     ON sales(sold_at);
CREATE INDEX ix_sales_customer ON sales(customer_id);

CREATE TABLE sale_items (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  sale_id TEXT NOT NULL, product_id TEXT NOT NULL, batch_id TEXT NOT NULL,
  qty INTEGER NOT NULL,                       -- base units
  units_per_pack INTEGER NOT NULL, mrp_per_pack INTEGER NOT NULL,  -- snapshots
  line_total INTEGER NOT NULL,                -- after line discount
  line_discount INTEGER NOT NULL DEFAULT 0,
  cost_total INTEGER NOT NULL                 -- qty × purchase cost, for profit
);
CREATE INDEX ix_sale_items_sale ON sale_items(sale_id);

CREATE TABLE customer_ledger (                -- + amount = customer owes MORE
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  customer_id TEXT NOT NULL,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('opening','sale_due','payment','sale_void','return_credit','adjustment')),
  amount INTEGER NOT NULL,
  method TEXT,                                -- for payments
  ref_type TEXT, ref_id TEXT, entry_at TEXT NOT NULL, note TEXT
);
CREATE INDEX ix_cl_customer ON customer_ledger(customer_id, entry_at);

CREATE TABLE due_promises (                   -- "শুক্রবার দিবে"
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  customer_id TEXT NOT NULL, promised_date TEXT NOT NULL, amount INTEGER,   -- NULL = full due
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','kept','missed','cancelled')),
  note TEXT
);
CREATE INDEX ix_promises_date ON due_promises(status, promised_date);

CREATE TABLE purchases (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  company_id TEXT NOT NULL, sr_id TEXT, supplier_invoice_no TEXT,
  purchased_at TEXT NOT NULL,
  subtotal INTEGER NOT NULL, discount INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL,
  paid INTEGER NOT NULL, due INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','void')),
  note TEXT
);

CREATE TABLE purchase_items (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  purchase_id TEXT NOT NULL, product_id TEXT NOT NULL, batch_id TEXT NOT NULL,
  qty INTEGER NOT NULL, free_qty INTEGER NOT NULL DEFAULT 0,     -- bonus units from company
  purchase_price_per_pack INTEGER NOT NULL, line_total INTEGER NOT NULL
);

CREATE TABLE supplier_ledger (                -- + amount = shop owes the company MORE
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  company_id TEXT NOT NULL,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('opening','purchase_due','payment','return_credit','purchase_void','adjustment')),
  amount INTEGER NOT NULL, method TEXT, ref_type TEXT, ref_id TEXT, entry_at TEXT NOT NULL, note TEXT
);

CREATE TABLE cash_entries (                   -- shop income/expense other than sales
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('income','expense','owner_withdraw','owner_deposit','sale_refund')),
  category TEXT NOT NULL,                     -- "দোকান ভাড়া", "বিদ্যুৎ বিল", "কর্মচারী বেতন"
  amount INTEGER NOT NULL, entry_at TEXT NOT NULL, note TEXT
);

CREATE TABLE licenses (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,                         -- "ড্রাগ লাইসেন্স", "ট্রেড লাইসেন্স"
  number TEXT, expiry_date TEXT NOT NULL, remind_days_before INTEGER NOT NULL DEFAULT 30, note TEXT
);

-- ───────── views (derived, never stored, never synced) ─────────
CREATE VIEW v_batch_stock AS
  SELECT b.id AS batch_id, b.product_id, b.batch_no, b.expiry_date, b.units_per_pack,
         b.mrp_per_pack, b.purchase_price_per_pack,
         COALESCE(SUM(CASE WHEN m.deleted = 0 THEN m.qty END), 0) AS qty
  FROM batches b LEFT JOIN stock_movements m ON m.batch_id = b.id
  WHERE b.deleted = 0
  GROUP BY b.id;

CREATE VIEW v_product_stock AS
  SELECT p.id AS product_id, COALESCE(SUM(s.qty), 0) AS qty,
         MIN(CASE WHEN s.qty > 0 THEN s.expiry_date END) AS nearest_expiry
  FROM products p LEFT JOIN v_batch_stock s ON s.product_id = p.id
  WHERE p.deleted = 0
  GROUP BY p.id;

CREATE VIEW v_customer_balance AS
  SELECT c.id AS customer_id, COALESCE(SUM(CASE WHEN l.deleted = 0 THEN l.amount END), 0) AS balance,
         MAX(CASE WHEN l.entry_type = 'payment' AND l.deleted = 0 THEN l.entry_at END) AS last_payment_at
  FROM customers c LEFT JOIN customer_ledger l ON l.customer_id = c.id
  WHERE c.deleted = 0
  GROUP BY c.id;

CREATE VIEW v_supplier_balance AS
  SELECT co.id AS company_id, COALESCE(SUM(CASE WHEN l.deleted = 0 THEN l.amount END), 0) AS balance
  FROM companies co LEFT JOIN supplier_ledger l ON l.company_id = co.id
  WHERE co.deleted = 0
  GROUP BY co.id;
