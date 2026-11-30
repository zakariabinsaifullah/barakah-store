# Barakah Store (বারাকাহ স্টোর) — Complete Build Plan

> Offline-first desktop app for a small rural **medicine + variety store** in Bangladesh.
> Stack (fixed): **Tauri 2 · React + TypeScript · SQLite · Firebase Firestore (sync) · Google Drive folder (backup)**.
> Primary UI language: **Bangla (Banglish where natural)**, with English as a second language.
>
> **Shop and app name: "Barakah Store" (বারাকাহ স্টোর).** Keep the app name in one constant (`APP_NAME` / `APP_NAME_BN` in `src/config/app.ts`) and use it everywhere (window title, sidebar header, installer, backup file names). Tauri bundle identifier: `com.barakahstore.app`; product name in `tauri.conf.json`: `Barakah Store`.

---

## 0. How Claude Code should use this document

1. Build **one phase at a time** (see §14). Do not start the next phase until the current phase's acceptance criteria pass.
2. At the end of every phase:
   - run `npm run typecheck`, `npm run test`, `npm run build`, and `cargo check` in `src-tauri`;
   - tick the phase's checklist in `PROGRESS.md` (create it in Phase 0 by copying the checklists from §14);
   - write a short summary **in simple Bangla** for the shop owner: what now works, how to try it, and what comes next.
3. When something is ambiguous, use the defaults in **§15 (decisions already made)**. Ask the owner only when the choice cannot be undone (data deletion, schema changes after real data exists, anything that costs money).
4. Never add a paid service, a paid API or a feature that needs a server the owner must run.
5. Follow the rules in `CLAUDE.md` at all times (money in paisa, all UI text through i18n, writes only through repositories, etc.).

---

## 1. Product summary

One shop owner runs the shop with 1–3 computers in **different places** (e.g. shop + home). The app must:

- keep the product list (medicine and variety goods) with **batch-wise expiry and stock**;
- do fast counter sales (POS) with automatic stock reduction (FEFO — first-expiry-first-out);
- keep customers, **dues (বাকি)**, part payments and promised payment dates;
- keep companies (brands/suppliers) with their **SR** details, purchases and the shop's payable to each company;
- show a daily **"আজকের সতর্কতা" (today's alerts)** dashboard plus OS notifications: low stock, expiring in ≤ 7 days, expired stock, dues promised today, SR visiting today, licence renewals, backup/sync health;
- back up to a Google-Drive-synced folder (and a pen drive) and restore safely;
- sync data between devices through the owner's **own free Firebase project**, while working 100 % offline.

## 2. Users, environment and limits

| Item | Value |
|---|---|
| Users | 1 owner (maybe 1 helper using the owner's login). No multi-user roles in v1. |
| Devices | 1–3, different locations, Windows 10/11, macOS 10.15+, Linux (Ubuntu 22.04+). |
| Hardware | Low-end: 4 GB RAM, 1366×768 screen, slow HDD. App must start in < 3 s and stay smooth. |
| Internet | Intermittent; often none for days. Power cuts are common. |
| Data size | ~500–1,000 customers, ~2,000–5,000 products, ~50–200 sales/day. |
| Cost | **Zero.** Only free tiers. |
| Literacy | Owner reads Bangla comfortably; UI must be simple, big, forgiving. |

Firestore free (Spark) quota is 1 GiB stored, 50,000 reads/day, 20,000 writes/day. Estimated use: 150 sales/day × ~8 rows ≈ 1,200 writes/day → well inside the quota. The sync engine must still **meter and throttle** itself (see §11.8).

## 3. Tech stack (fixed — do not substitute)

| Layer | Choice | Notes |
|---|---|---|
| Shell | **Tauri 2** | Windows/macOS/Linux installers from one codebase. |
| Frontend | **React 18 + TypeScript (strict) + Vite** | |
| Styling | **Tailwind CSS + shadcn/ui** (Radix) | Large touch targets, high contrast. |
| Routing | React Router | |
| Data fetching/cache | TanStack Query | Invalidate after local writes and after each sync pull. |
| Forms | react-hook-form + zod | zod schemas are the single source of validation. |
| Long lists | TanStack Virtual | Product/customer lists can be thousands of rows. |
| i18n | i18next + react-i18next | `bn` default, `en` secondary. |
| Fonts | `@fontsource/noto-sans-bengali`, `@fontsource/noto-serif-bengali`, `@fontsource/hind-siliguri` | **Bundled locally** (no internet at runtime). |
| Local DB | **SQLite via a custom Rust bridge using `rusqlite` (feature `bundled`)** | See §4.2. Do **not** use `tauri-plugin-sql` (its connection pool makes multi-statement transactions unreliable). |
| IDs | UUID v7 (`uuid` npm package, `v7()`) | Time-ordered, safe across devices. |
| Cloud sync | Firebase JS SDK (modular): `firebase/app`, `firebase/auth`, `firebase/firestore` | Email/password auth only (OAuth popups don't work well in Tauri webviews). Use `memoryLocalCache` — SQLite is our offline store, not Firestore's cache. |
| Tauri plugins | `notification`, `dialog`, `opener`, `single-instance`, `window-state` (optional: `updater`) | |
| Tests | Vitest (TS), `cargo test` (Rust) | TS DB tests use a Node adapter over `better-sqlite3` implementing the same `Db` interface. |
| CI / release | GitHub Actions + `tauri-apps/tauri-action` (matrix: windows-latest, macos-latest, ubuntu-22.04) | |

## 4. Architecture

```
┌──────────────────────────── Tauri window (WebView) ────────────────────────────┐
│  UI (React screens, shadcn components, i18n)                                   │
│        │ uses                                                                  │
│  Features (products, sales, customers, dues, companies, purchases, cash,       │
│            reports, dashboard/alerts, settings, backup, sync)                  │
│        │ call                                                                  │
│  Domain (pure TS, fully unit-tested): money, digits, phone, hlc, fefo,         │
│          invoiceNo, alerts, ledger math                                        │
│        │                                                                       │
│  Repositories (only place that writes SQL; every synced write also enqueues    │
│                the row in sync_outbox inside the SAME transaction)             │
│        │ Db interface: query(), batch()                                        │
├────────┼───────────────────────────────────────────────────────────────────────┤
│  Rust (thin, no business logic):                                               │
│   db_query / db_batch (one transaction) · migrations · backup (VACUUM INTO) ·  │
│   restore · integrity_check · app paths                                        │
│        │                                                                       │
│  SQLite file (WAL)  ──►  Backups: <Drive-synced folder>/BarakahStore/*.db      │
└────────────────────────────────────────────────────────────────────────────────┘
          ▲  sync engine (TS) pushes/pulls rows  ▼
   Firebase Firestore (owner's own free project):  shops/{uid}/records/{table_id}
```

### 4.1 Folder structure

```
barakah-store/
├─ CLAUDE.md                # project rules (read every session)
├─ PLAN.md                  # this file
├─ PROGRESS.md              # phase checklists, kept up to date
├─ docs/
│  ├─ FIREBASE_SETUP_BN.md  # step-by-step Bangla guide for the owner (Phase 7)
│  ├─ BACKUP_GUIDE_BN.md    # Bangla guide: Drive for Desktop, pen drive, restore (Phase 3)
│  └─ templates/            # CSV import templates (Phase 6)
├─ src-tauri/
│  ├─ src/{main.rs, lib.rs, db.rs, backup.rs, paths.rs}
│  ├─ migrations/0001_init.sql, 0002_....sql   # embedded with include_str!
│  └─ tauri.conf.json
├─ src/
│  ├─ config/app.ts   # APP_NAME = 'Barakah Store', APP_NAME_BN = 'বারাকাহ স্টোর'
│  ├─ app/            # router, layout (sidebar + topbar), providers
│  ├─ components/ui/  # shadcn components
│  ├─ components/     # shared: MoneyText, QtyText, DateText, SearchBox, EmptyState, ConfirmDialog
│  ├─ features/
│  │  ├─ dashboard/ products/ sales/ customers/ dues/ companies/
│  │  ├─ purchases/ cash/ reports/ licenses/ settings/ backup/ sync/ setup/
│  ├─ db/
│  │  ├─ client.ts          # Db interface + Tauri implementation
│  │  ├─ schema.ts          # TS row types mirroring SQL
│  │  └─ repos/*.ts         # one repo per aggregate
│  ├─ domain/  money.ts digits.ts phone.ts hlc.ts fefo.ts invoiceNo.ts alerts.ts dates.ts search.ts
│  ├─ sync/    engine.ts firebase.ts quota.ts
│  ├─ i18n/    index.ts bn.json en.json
│  └─ styles/  fonts.css globals.css
└─ tests/   (Vitest; node-sqlite adapter in tests/helpers)
```

### 4.2 Rust DB bridge (the only Rust "logic")

Commands (all `async`, errors returned as `{ code, message }`):

| Command | Purpose |
|---|---|
| `db_query(sql: String, params: Vec<Value>) -> Vec<Map>` | Read-only SELECT. Reject statements that don't start with `SELECT`/`WITH`. |
| `db_batch(stmts: Vec<{sql, params}>) -> Vec<{changes, last_insert_rowid}>` | Runs all statements in **one** `BEGIN IMMEDIATE … COMMIT`; rolls back on any error. |
| `db_backup(dest_path: String) -> BackupInfo` | `VACUUM INTO dest_path` (consistent copy while app is running). Returns size + sha256. |
| `db_validate_backup(path) -> {ok, schema_version, shop_name, created_at}` | Opens read-only, runs `PRAGMA integrity_check`, reads `app_settings`. |
| `db_restore(path) -> ()` | Backs up current DB to `pre-restore-<ts>.db`, closes connection, copies file in, reopens, runs migrations. |
| `app_paths() -> {data_dir, db_path, default_backup_dir}` | |

On startup: open DB in app data dir, set `PRAGMA journal_mode=WAL; synchronous=NORMAL; foreign_keys=OFF; busy_timeout=5000;`, run pending migrations (tracked in `schema_migrations`), then show the window.

`foreign_keys=OFF` is intentional: synced rows can arrive out of order (a `sale_item` before its `sale`). Referential integrity is enforced in repositories, not by SQLite.

### 4.3 TS `Db` interface

```ts
export interface Db {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  batch(stmts: { sql: string; params?: unknown[] }[]): Promise<void>; // atomic
}
```
Repositories build the full list of statements for one business action (e.g. "complete sale") and send it as **one** `batch`. Tests swap in a `better-sqlite3` implementation.

---

## 5. Language, fonts, numbers and dates

### 5.1 Language rules
- Default language **Bangla**. English selectable in Settings; switch applies instantly.
- Use the words a Bangladeshi shopkeeper actually says. Do **not** force pure-Bangla translations of common loanwords. Use the glossary in **Appendix A** for every UI label; add new terms to it.
- Every user-visible string goes through i18n keys (`t('sales.newSale')`). No hard-coded text in components.
- Error messages are short, polite and tell the user what to do: "মোবাইল নম্বরটি ঠিক নেই — ১১ ডিজিট দিন (যেমন ০১৭১২৩৪৫৬৭৮)"।

### 5.2 Fonts
- Bundle three Bangla fonts (all open-source, OFL licence): **Noto Serif Bengali** (default UI font), **Noto Sans Bengali**, **Hind Siliguri**. Also offer a fourth option, **"সিস্টেম ফন্ট"**, which uses the OS Bangla font (Windows: Nirmala UI, macOS: Kohinoor Bangla, Linux/Android: Noto Sans Bengali). This is the font chat apps such as Claude normally fall back to.
- Settings → "ফন্ট" lets the owner pick one; show a live preview sentence: "নাপা ৫০০ মি.গ্রা. — ১০ পাতা — ৳১,২০০".
- Settings → "লেখার সাইজ": ছোট 14px / মাঝারি 15px (default) / স্বাভাবিক 16px / বড় 18px / খুব বড় 20px. Implement with a root CSS variable so the whole UI scales.
- Line-height ≥ 1.6 for Bangla text; never clip conjuncts (no fixed heights on text containers).

### 5.3 Numbers
- Setting "সংখ্যা দেখান": **বাংলা অঙ্ক (১২৩)** default, or English digits (123).
- Money format: `৳১,২৩,৪৫৬.৫০` (lakh grouping). Use `Intl.NumberFormat('bn-BD')` for Bangla digits and `Intl.NumberFormat('en-IN')` for English digits with lakh grouping. Hide `.০০` when the amount is a whole taka.
- **Inputs accept both Bangla and English digits** (`০-৯` and `0-9`) and normalise before parsing (`domain/digits.ts`). Also accept `.` and `,` sensibly.
- Money stored as **integer paisa**; quantities as **integer base units** (see §7.2).

### 5.4 Dates
- Store dates as ISO strings: `YYYY-MM-DD` for calendar dates, full ISO-8601 with offset for timestamps. Business timezone is fixed to **Asia/Dhaka** for "today", day reports and alerts, regardless of the PC's timezone setting.
- Display with `Intl.DateTimeFormat('bn-BD', …)` → "২৬ নভেম্বর ২০২৬". English mode → "26 Nov 2026".
- Expiry input: many medicines print only month/year. Expiry picker accepts `MM/YYYY` (stored as the **last day of that month**) or a full date.
- Week starts on **Saturday** (Bangladesh) in any calendar/weekday picker.
- Every date is chosen with the app's own calendar (`components/ui/date-picker.tsx`), never the browser's native date input: it shows the month and day numbers in the chosen language and digits and looks the same on every OS.

---

## 6. Data model

### 6.1 Conventions
- Every **synced** table has these columns:
  `id TEXT PRIMARY KEY` (UUID v7), `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL`, `hlc TEXT NOT NULL` (hybrid logical clock, §11.3), `device_id TEXT NOT NULL`, `deleted INTEGER NOT NULL DEFAULT 0`.
- **Never hard-delete** synced rows. Set `deleted = 1` (soft delete). Master records that are referenced (a product with sales) are **deactivated** (`is_active = 0`), not deleted.
- **Ledgers are append-only.** Stock movements, customer ledger and supplier ledger rows are never edited. Corrections are new rows (reversal/adjustment).
- Money columns end with nothing special but are always **paisa INTEGER**. Quantity columns are **base-unit INTEGER**.
- Normalised search column `search_text` = lowercase, Bangla digits → English, trimmed, joined fields; rebuilt by the repository on every insert/update.

### 6.2 `0001_init.sql`

```sql
-- ───────── local-only tables (NOT synced) ─────────
CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);

CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- keys: device_id, device_code, language, font, font_size, digits, backup_dir, backup_keep,
--       theme, pin_hash, pin_salt, expiry_warn_days, alert_notify_time, firebase_config, sync_enabled,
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
  /* SYNC_COLS */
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
  customer_id TEXT,                -- NULL = walk-in (নগদ কাস্টমার)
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
```

`0004_product_indication.sql` adds `products.indication TEXT` — what a medicine is used for ("কী কাজে লাগে", e.g. "জ্বর, ব্যথা"): free text on the medicine form, shown in the list, product page and sale search, and included in `search_text`.

`0002_customer_vip.sql` adds `customers.is_vip INTEGER NOT NULL DEFAULT 0` (see §8.6).

> Performance note: with ~100k movement rows, `SUM` per batch with `ix_mov_batch` is fast enough. Do **not** add a cached stock column (it would need its own sync and conflict handling). Only add a cache if profiling on a low-end PC shows > 200 ms queries.

The list of synced tables lives in one constant `SYNCED_TABLES` in `src/sync/tables.ts`. Repositories, backup and sync all read from it.

---

## 7. Domain rules

### 7.1 Money
- Integer paisa everywhere. `domain/money.ts`: `toPaisa(input: string)`, `formatTaka(paisa, digits)`, `mulDiv(a, b, c)` with banker-safe rounding (round half up to paisa).
- Line total for loose sales: `round(qty × mrp_per_pack / units_per_pack)`.
- Setting "মোট টাকা রাউন্ড করুন" (default ON): round the sale total to the nearest whole taka; store the difference in `round_off`.

### 7.2 Units and quantities
- Stock is always counted in **base units** (e.g. tablets).
- Display helper `formatQty(qty, product)` → "৫ পাতা ৩ পিস" when `units_per_pack > 1`, otherwise "১২ পিস" / "৩ বোতল".
- POS qty input lets the owner switch between **পাতা/বক্স (pack)** and **পিস (loose)** with one key (`Tab` or a toggle). If `allow_loose_sale = 0`, only packs.

### 7.3 Batches, FEFO and expiry
- Selling picks batches **FEFO** (earliest `expiry_date` first; NULL expiry last; then oldest `received_at`). One cart line may split across batches; store one `sale_item` per batch.
- **Expired batches are never auto-picked.** If only expired stock remains, show "এই পণ্যের মেয়াদ শেষ — বিক্রি করা যাবে না" and block, unless the owner explicitly picks the batch and confirms (setting "মেয়াদোত্তীর্ণ বিক্রি ব্লক করুন" default ON = hard block).
- Owner can open "ব্যাচ বদলান" on a cart line and pick a specific batch manually.
- Batch MRP is used for the price (MRP can differ between batches). If batches with different MRP are combined in one line, split the line visibly.
- Selling more than stock: allowed only with a confirm ("স্টকে আছে ৩ পিস, তবুও বিক্রি করবেন?") because physical stock may be ahead of the data; creates negative stock that shows up in the "স্টক মিলান" report.

### 7.4 Sales lifecycle
- A sale is created in one atomic `batch`: `sales` + `sale_items` + `stock_movements(type='sale', qty<0)` + (if due > 0) `customer_ledger(type='sale_due', +due)` + outbox rows.
- Walk-in customers cannot have due: if `paid < total`, the cashier must select/create a customer.
- If due would exceed `credit_limit`, warn (not block): "বাকির সীমা ছাড়িয়ে যাচ্ছে (সীমা ৳২,০০০)".
- **Sales are never edited after saving.** "বাতিল (Void)" sets `status='void'`, writes reversal `stock_movements(type='sale_void', +qty)` and `customer_ledger(type='sale_void', −due)`. To correct, void and re-sell (offer a "কপি করে নতুন বিক্রি" button).
- **Customer return** of some items (from the sale detail screen, "ফেরত নিন"; only for a `completed` sale, and never more than the quantity sold minus earlier returns), in one atomic batch:
  - `stock_movements(type='customer_return', +qty, ref_type='sale_item', ref_id=<sale_item id>)` to the same batch;
  - return value = `mulDiv(sale_item.line_total, returned_qty, sale_item.qty)`, reduced by the same share of the sale-level discount and round-off;
  - refund, chosen by the cashier: **cash** → `cash_entries(entry_type='sale_refund', amount)`; or **ledger credit** (default when the customer has a balance) → `customer_ledger(entry_type='return_credit', −value, ref_type='sale', ref_id=<sale id>)`. Walk-in sales can only be refunded in cash.
  - Reports: sales and profit subtract returns (value from the rule above, cost = same share of `sale_item.cost_total`). `sale_refund` is not an expense; it reduces cash sales in the cash book.

### 7.5 Invoice numbers
- Format `<device_code>-<6-digit counter>` e.g. `A-000123`, counter from local `invoice_counters` (per device, never synced → no collisions across devices). Displayed with Bangla digits in Bangla mode.
- **Counter repair:** the counter is local-only, so restoring an older backup would rewind it and re-issue used numbers. On every app start, after every restore and after every sync pull, set `last_no = max(last_no, highest counter found in sales.invoice_no for this device_code)`. The sale-save batch also reads the counter inside the same batch, so two saves can never share a number.

### 7.6 Dues (বাকি)
- Customer balance = `SUM(customer_ledger.amount)`. Positive = customer owes the shop.
- "বাকি জমা নিন" (receive payment): amount + method + optional note → `customer_ledger(type='payment', −amount)`. Partial payments allowed. Overpayment → confirm, results in negative balance shown as "অগ্রিম (advance)".
- Promises: when a due is created or later, owner can set "কবে দিবে" (date + optional amount). A payment marks today's/overdue pending promises as `kept` if the balance target is reached; promises whose date passed without payment become `missed` (computed at dashboard load).
- Customer statement (খতিয়ান) shows every ledger line with running balance; printable and shareable.

### 7.7 Purchases and payable
- Purchase = `purchases` + `purchase_items` + one new `batches` row per item (or reuse an existing batch with the same product+batch_no+expiry) + `stock_movements(type='purchase', +qty incl. free_qty)` + (if due) `supplier_ledger(type='purchase_due', +due)`.
- Updating product default MRP/cost from the purchase is offered as a checkbox ("নতুন দাম পণ্যে সেভ করুন").
- Pay company: `supplier_ledger(type='payment', −amount)`.
- Return to company (expired/damaged): `stock_movements(type='supplier_return', −qty)` + `supplier_ledger(type='return_credit', −value)`.

### 7.8 Phone numbers
- Accept `01XXXXXXXXX`, `+8801XXXXXXXXX`, `8801…`, Bangla digits. Store as `01XXXXXXXXX`. Validate `^01[3-9]\d{8}$`.
- WhatsApp link: `https://wa.me/8801XXXXXXXXX?text=<urlencoded>` opened via `plugin-opener`. Also a "কল" button using `tel:`.

### 7.9 Search
- Products: match `search_text` (`name`, `name_bn`, `generic_name`, `strength`, `barcode`, company name) with `LIKE %term%`, rank: exact name prefix > word prefix > generic match. Show stock and nearest expiry in results.
- **Alternatives (বিকল্প ব্র্যান্ড):** on any medicine, "একই জেনেরিকের অন্য ব্র্যান্ড" lists products with the same `generic_name + strength + dosage_form` that have stock > 0. This is shown in POS when the searched item is out of stock.
- Customers: name, phone, village, father_or_ref.

---

## 8. Screens and UX

### 8.1 Global layout
- Left sidebar (icons + Bangla labels, collapsible): ড্যাশবোর্ড · **বিক্রি** (sub-menu: নতুন বিক্রি · বিক্রির লিস্ট) · **মেডিসিন** · **ভ্যারাইটিজ** · **মাল কেনা** (sub-menu: নতুন কেনা · কেনার লিস্ট · ফেরত লিস্ট) · **কাস্টমার** (sub-menu: সব কাস্টমার · বাকি · ভিআইপি) · **কোম্পানি ও এসআর** (sub-menu: মেডিসিন · ভ্যারাইটিজ) · ক্যাশ হিসাব · রিপোর্ট · সেটিংস.
- Top bar: shop name, today's date (Bangla), **sync status chip** (✓ সিঙ্ক হয়েছে ১০ মিনিট আগে / ⟳ সিঙ্ক হচ্ছে / ⚠ অফলাইন — ১২টি পরিবর্তন বাকি), backup status chip, alert bell with count, language toggle (বাংলা | EN).
- Baseline resolution 1366×768; no horizontal scrolling. Every screen (lists, single product / company / customer pages, settings) uses the **full width** of the content area; never centre a page in a narrow column. Buttons ≥ 40 px tall. Primary actions on the right.
- **Look:** elegant **dark navy blue** with cool grays, with a **light and a dark theme** (Settings → "থিম", and a sun/moon button in the top bar; light is the default; stored per device in `app_settings.theme`). All colours are CSS tokens in `styles/globals.css`; components never hard-code a colour. The sidebar and primary buttons are navy (a brighter blue in the dark theme); one blue accent marks the current menu item, selection and focus. Colour is kept only for meaning: red = void/delete, amber = warnings, green = success/received.
- Every destructive action uses a confirm dialog that states the effect in Bangla.
- Empty states explain what to do next ("এখনও কোনো পণ্য নেই — 'নতুন পণ্য' চাপুন বা CSV থেকে ইমপোর্ট করুন").
- Keyboard: `F2` new sale, `F3` product search, `F4` customer search, `F9` receive due, `Ctrl+S` save, `Esc` close dialog. Show shortcuts in tooltips.

### 8.2 ড্যাশবোর্ড (Dashboard — opens by default)
- **আজকের সতর্কতা** cards (each clickable to a filtered list, each item dismissible "আজকের জন্য লুকান"):
  1. মেয়াদ শেষ হয়ে গেছে (expired, stock > 0) — red
  2. ৭ দিনের মধ্যে মেয়াদ শেষ — amber (days configurable)
  3. ৩০ দিনের মধ্যে মেয়াদ শেষ — info
  4. স্টক শেষ (stock ≤ 0, active, reorder_level > 0)
  5. স্টক কম (0 < stock ≤ reorder_level)
  6. আজ বাকি দেওয়ার কথা (promises today) + মেয়াদ পেরিয়েছে (missed promises) — with WhatsApp/কল buttons
  7. বাকির সীমা পেরিয়েছে
  8. আজ এসআর আসবে (SR visit day = today) → button "অর্ডার লিস্ট দেখুন"
  9. লাইসেন্স রিনিউ (within remind_days_before)
  10. ব্যাকআপ নেওয়া হয়নি ৩ দিন / সিঙ্ক হয়নি ২৪ ঘণ্টা / কম্পিউটারের সময় ভুল (clock skew, §11.7)
- Today's numbers: বিক্রি, লাভ, নগদ জমা, বাকি দেওয়া হয়েছে, বাকি আদায়, খরচ.
- Quick buttons: নতুন বিক্রি, বাকি জমা নিন, নতুন পণ্য, মাল কেনা.

### 8.3 বিক্রি (POS)
- Left: search box (auto-focus) with live results (name, strength, stock, nearest expiry, rack, MRP, Rx badge). `Enter` adds the top result; arrow keys navigate.
- Cart table: পণ্য · ব্যাচ/মেয়াদ · পরিমাণ (pack/loose toggle) · দাম · ছাড় · মোট · ✕.
- Right panel: কাস্টমার (default "নগদ কাস্টমার"; search or quick-add name+phone), সাবটোটাল, ছাড় (৳ or %), রাউন্ড, মোট, জমা (defaults to total), বাকি (auto), পেমেন্ট মেথড (ক্যাশ/বিকাশ/নগদ/রকেট), "কবে দিবে" date when due > 0, নোট.
- Buttons: **সেভ করুন** (`Ctrl+S`), **সেভ ও মেমো প্রিন্ট**, হোল্ড (park cart, max 5), বাতিল.
- Out of stock → show alternatives (§7.9). Expiring ≤ 7 days → small amber badge on the line.
- After save: toast with invoice no, cart clears, focus returns to search.
- Sales list: filter by date/customer/method/status; open → details, void, reprint, copy to new sale.

### 8.4 মেডিসিন and ভ্যারাইটিজ (Products & stock — two separate menus)
- Medicine and variety goods each have **their own sidebar menu and screen** (`/medicine`, `/variety`). Both are the same list/form/detail components and the same `products` table, fixed to one `kind`: the list only shows that kind, "নতুন পণ্য" creates that kind, and the form shows only that kind's fields (no kind switch). Stock count, filters and CSV import work inside the current kind. POS search, purchases, reports and alerts still cover both kinds together.
- List (virtualised): name, generic+strength (medicine) or category (variety), company, stock (formatted), nearest expiry, MRP, rack. Filters: company, low stock, expiring, expired, inactive.
- Product form: fields depend on the menu it was opened from (medicine shows generic/strength/form/Rx; variety shows category). Fields from §6. Smart defaults: medicine → base_unit "পিস", pack_unit "পাতা", units_per_pack 10, track_expiry ON.
- Duplicate check on save: same name+strength+form+company → "এই পণ্য আগে থেকেই আছে" with link.
- Product detail: batches (batch no, expiry, qty, MRP, cost), movement history, sales chart (last 90 days), alternatives.
- Actions: **ওপেনিং স্টক যোগ** (batch + expiry + qty + cost), **স্টক সমন্বয়** (adjustment with reason: গণনায় পার্থক্য / নষ্ট / হারানো), **মেয়াদোত্তীর্ণ বাদ দিন** (write-off), **কোম্পানিতে ফেরত**.
- "স্টক মিলান" (stock count) mode: pick a rack or company, enter counted qty per product, app writes adjustment movements for differences.

### 8.5 মাল কেনা (Purchases)
- Choose company → SR (filtered) → supplier memo no → add lines (product search, batch no, expiry MM/YYYY, qty in packs, free qty, cost per pack, MRP per pack) → totals, discount, paid, due → save.
- Purchases list + detail + void (reverses movements and ledger; blocked if any unit of these batches has been sold — then only "return to company").

### 8.6 কাস্টমার (Customers) — sub-menu: সব কাস্টমার · বাকি · ভিআইপি
- Use the Banglish word **কাস্টমার** everywhere (never গ্রাহক).
- The sidebar item "কাস্টমার" opens a sub-menu with three screens that share one list component:
  - **সব কাস্টমার** (`/customers`): every active customer, with filter buttons সব / বাকি আছে / বাকি নেই (the ভিআইপি screen has the same buttons).
  - **বাকি** (`/customers/dues`): only customers with balance > 0, sorted by balance; total due at the top; "বাকি জমা নিন", promises and the "আজকের তালিকা" reminders live here.
  - **ভিআইপি** (`/customers/vip`): customers the owner marked as VIP (`customers.is_vip = 1`, a star toggle on the customer form, detail and list rows). A VIP badge shows next to the name in lists and at POS. VIP is a manual mark only; it changes no price or credit rule in v1.
- Customer list with balance column, filters: শুধু বাকি আছে, সীমা পেরিয়েছে, আজকের প্রতিশ্রুতি, ৩০+ দিন পরিশোধ নেই. Sort by balance or last payment.
- Customer form: name, phone, village, address, father_or_ref, credit limit, note. Duplicate-phone warning.
- Customer detail: balance (big), "বাকি জমা নিন", "কবে দিবে সেট করুন", WhatsApp reminder, statement with running balance, purchase history.
- **WhatsApp reminder text** (editable template in settings):
  `আসসালামু আলাইকুম {name}, {shop} এ আপনার বাকি {balance} টাকা। সুবিধামতো পরিশোধ করার অনুরোধ রইল। ধন্যবাদ।`
- Bulk: "আজকের তালিকা" view lists every customer to remind today with one-click WhatsApp per row (no bulk auto-send; it opens WhatsApp each time).

### 8.7 কোম্পানি ও এসআর (Companies & SRs) — sub-menu: মেডিসিন · ভ্যারাইটিজ
- Two sub-menus share one list component: **মেডিসিন** (`/companies/medicine`, `companies.kind = 'pharma'`) and **ভ্যারাইটিজ** (`/companies/variety`, every other kind). The company form offers only these two kinds (stored as `pharma` / `fmcg`); a new company takes the kind of the sub-menu it was added from. Each row has separate columns for the SR name and the SR mobile (one line per SR), and the search also matches an SR's name or mobile.
- Company list: name, kind, payable balance, number of products, SR count.
- Company detail tabs: তথ্য · এসআর (list with phones and visit days, call/WhatsApp) · পণ্য · কেনা · লেনদেন (supplier ledger) · **অর্ডার লিস্ট**.
- **Order list** for a company: products of that company where stock ≤ reorder_level (or out of stock), with suggested qty = max(reorder_level × 2 − stock, 1 pack) rounded up to packs, editable; actions: print, copy as text, send via WhatsApp to the SR.
- "টাকা পরিশোধ" button for payable.

### 8.8 ক্যাশ হিসাব (Cash book)
- Add income/expense/owner withdraw/deposit with category (autocomplete from past categories; seed: দোকান ভাড়া, বিদ্যুৎ বিল, কর্মচারী বেতন, যাতায়াত, চা-নাস্তা, অন্যান্য).
- Day view: opening cash (manual first day; thereafter computed), + cash sales, + due collected (cash), + other income, − cash paid to companies, − expenses, − owner withdraw = closing cash. "ক্যাশ মিলান" lets the owner enter physical cash and see the difference.

### 8.9 রিপোর্ট (Reports) — all with date range, Bangla print layout, CSV export
1. দৈনিক/মাসিক বিক্রি (total, by payment method, by device)
2. লাভ-ক্ষতি (sales − cost − expenses)
3. স্টক রিপোর্ট (qty and value at cost and MRP, by company)
4. মেয়াদ রিপোর্ট (expired / ≤7 / ≤30 / ≤90 days, value at cost)
5. বাকির তালিকা (customers with balance, aging buckets 0–30/31–60/61–90/90+ days since last payment)
6. কোম্পানির পাওনা (shop's payable by company)
7. বেশি বিক্রি / কম বিক্রি পণ্য (top 50 / no sale in 60 days)
8. স্টক মুভমেন্ট (per product)
9. ক্যাশ বুক

### 8.10 সেটিংস (Settings)
- দোকানের তথ্য (shop_profile) · ভাষা · ফন্ট + লেখার সাইজ + preview · সংখ্যা (বাংলা/ইংরেজি) · মেয়াদ সতর্কতা (দিন) · নোটিফিকেশনের সময় (default 09:00) · মোট রাউন্ড · মেয়াদোত্তীর্ণ বিক্রি ব্লক · WhatsApp template · মেমো ফুটার · ব্যাকআপ (§10) · ক্লাউড সিঙ্ক (§11) · ডিভাইস (name, code) · পিন লক (§12) · লাইসেন্স তালিকা · ইমপোর্ট/এক্সপোর্ট · অ্যাপ সম্পর্কে (version, data folder path, "ডেটা ফোল্ডার খুলুন").

### 8.11 First-run setup wizard (সেটআপ)
1. ভাষা ও ফন্ট (with preview).
2. দোকানের তথ্য (name pre-filled: **Barakah Store / বারাকাহ স্টোর**, editable).
3. এই কম্পিউটারের নাম (e.g. "দোকানের পিসি").
4. ব্যাকআপ ফোল্ডার নির্বাচন (explain Google Drive for Desktop in one paragraph + link to `docs/BACKUP_GUIDE_BN.md`); "পরে করব" allowed but dashboard will warn.
5. পিন সেট করুন (optional).
6. "এটা কি নতুন দোকান, নাকি আগের দোকানের সাথে যুক্ত করবেন?" → New shop: finish. Join existing: go to §11.6.

### 8.12 Printing (memo)
- Two layouts via print CSS: **80 mm thermal** and **A5**. Content: shop name/address/phone/drug licence, invoice no, date, customer, items (name, qty, price, total), totals, paid, due, previous due and total due (if customer), footer text. Bangla font embedded. Use the webview's print dialog (`window.print()`), no direct printer drivers.

---

## 9. Alerts and notifications

- `domain/alerts.ts` exposes `computeAlerts(db, today): Alert[]`. Each alert has a stable `key` (e.g. `expiry7:<batch_id>`, `promise:<promise_id>:<date>`), `severity` (`danger|warning|info`), `title`, `detail`, `action` (route + params).
- Dashboard renders them grouped; dismissing stores the key in `dismissed_alerts` until tomorrow (or until the condition changes).
- **OS notifications** (`plugin-notification`): on app start and at the configured time each day (check every 15 min while running), send **one summary notification** per day, e.g. "আজ: ৩টি পণ্যের মেয়াদ ৭ দিনে শেষ, ৫ জনের বাকি দেওয়ার দিন, স্কয়ারের এসআর আসবে". Clicking focuses the app on the dashboard. Never spam: at most 1 summary + 1 for new urgent items per day.
- The app should offer (Settings) "কম্পিউটার চালু হলে অ্যাপ চালু করুন" (autostart plugin, optional) and minimise-to-tray so notifications fire.

---

## 10. Backup and restore

### 10.1 Where backups go
- Owner picks a **backup folder**. Recommended: a folder inside the **Google Drive for Desktop** synced drive (Windows/macOS), e.g. `G:\My Drive\BarakahStore-Backup`. Drive for Desktop uploads it automatically when internet is available — no Google API code needed in the app.
- **Linux:** Google Drive for Desktop does not exist on Linux. The guide should suggest `rclone` (or any sync tool) pointed at the same folder, or relying on pen-drive backups + Firestore sync.
- A second optional folder for **pen drive / external disk** ("পেনড্রাইভে ব্যাকআপ" button that asks for a folder each time).

### 10.2 When
- Automatically: on app close, once per day on first launch, and after every 100 sales.
- Manually: "এখনই ব্যাকআপ নিন" button (Settings + backup chip).
- File name: `barakahstore_<device_code>_<YYYY-MM-DD_HHmm>.db`. Use `db_backup` (VACUUM INTO) → never copy the live file.
- Keep the newest **30** backups per device in the folder (configurable); delete older ones only from the app's own naming pattern.
- **Never** place the live database inside the Drive folder (warn if the chosen data dir is inside it).

### 10.3 Restore
- "ব্যাকআপ থেকে ফিরিয়ে আনুন": choose file → `db_validate_backup` → show shop name, date, counts (products/customers/sales) → type-to-confirm ("ফিরিয়ে আনুন") → `db_restore` (auto-saves current DB as `pre-restore-*.db` first) → reload app.
- After every restore: repair the invoice counter (§7.5) before the first sale can be saved.
- After restore with sync enabled: keep the restored `sync_state.pull_cursor` so changes made after the backup (that exist in Firestore) are pulled back automatically. Re-enqueue nothing; any un-pushed outbox in the backup is pushed normally (LWW makes it safe).

### 10.4 Export
- Full export to a ZIP of CSVs (one per table) for the owner's own records.

---

## 11. Cloud sync (Firebase Firestore)

### 11.1 Model
- **Local SQLite is the source of truth on each device.** Firestore is a relay and an extra copy.
- Each synced row is mirrored as one Firestore document:
  `shops/{shopUid}/records/{table}__{rowId}` with fields:
  `t` (table), `id`, `d` (JSON string of the full row), `hlc`, `dev` (device_id), `del` (0/1), `sts` (`serverTimestamp()`).
- `shopUid` = the Firebase Auth uid of the shop account. **All devices sign in with the same shop account** (email + password). Single-account model keeps security rules simple and free of extra reads.

### 11.2 Writing locally
- Every repository write to a synced table, inside the same `db_batch`:
  1. sets `updated_at`, `hlc = clock.now()`, `device_id`;
  2. `INSERT INTO sync_outbox(tbl,row_id,queued_at) VALUES (…) ON CONFLICT(tbl,row_id) DO UPDATE SET queued_at = excluded.queued_at, attempts = 0`.
- The outbox works from **Phase 0**, even before sync exists, so enabling sync later uploads all history.

### 11.3 Hybrid logical clock (`domain/hlc.ts`)
- Format: `<13-digit ms>:<4-char base36 counter>:<device_id>` → lexicographically sortable string.
- `now()`: `pt = max(Date.now(), last.pt)`; same pt → counter+1, else counter 0.
- `receive(remoteHlc)`: advance local clock to `max(local, remote)` (standard HLC).
- Conflict rule: **Last-Writer-Wins per row** by `hlc` string comparison. Ledgers are append-only, so only master data (products, customers, companies, SRs, the shop profile, promise status, sale status) can ever conflict. `app_settings` is per device and never synced (§6.2).

### 11.4 Push
- Runs when online: every 60 s, after each sale (debounced 5 s), on "এখনই সিঙ্ক" and on app close (best effort, 5 s timeout).
- Read up to 400 outbox entries ordered by `seq`; load current row for each; write with a `writeBatch` (≤ 400 ops).
- Security rules reject an update whose `hlc` is not newer than the stored one. If a batch fails with `permission-denied`, retry the docs one by one; for a doc that is rejected, drop it from the outbox (cloud already has a newer version, which the next pull will bring).
- On success delete those outbox rows. On network error increment `attempts`, keep them, back off (1 min → 5 min → 15 min).

### 11.5 Pull
- `getDocsFromServer(query(records, where('sts','>', cursor − 2 min), orderBy('sts'), limit(500)))`, repeat until fewer than 500.
- For each doc: skip if `dev == this device` and local hlc ≥ doc hlc; otherwise apply if `doc.hlc > local.hlc` (or row missing) using `INSERT … ON CONFLICT(id) DO UPDATE` with the row from `d`; always `clock.receive(doc.hlc)`.
- Applying is **idempotent**, so the 2-minute overlap is safe (protects against late-committed timestamps).
- Store the max `sts` seen as `sync_state.pull_cursor`. After pull, invalidate TanStack Query caches and recompute alerts.
- Optional: while the app is open and online, attach an `onSnapshot` listener on `sts > cursor` for near-real-time updates; fall back to polling every 2 min.

### 11.6 Joining a second device
1. Install app → setup wizard → "আগের দোকানের সাথে যুক্ত করুন".
2. Enter Firebase config (or import the `firebase-config.json` exported from device 1) and sign in.
3. **Recommended path:** restore the latest backup file from the Drive folder first, then pull only the delta (cheap on quota).
   Alternative: full download from Firestore (warn: "পুরো ডেটা নামাতে অনেক রিড লাগবে; প্রয়োজনে কয়েক দিনে শেষ হবে" — the quota guard throttles it).
4. Device gets a new `device_id` and the next free `device_code` (read `devices` rows; pick the next letter).
5. **Reset the copied identity.** A backup restored on the joining device carries device 1's local-only data. In the same batch that assigns the new identity: replace `device_id`/`device_code` in `app_settings`, clear `pin_hash`/`pin_salt`, `backup_dir`, `last_backup_at`, delete all rows from `sync_outbox`, `invoice_counters` and `dismissed_alerts`, keep `sync_state.pull_cursor` (so only the delta is pulled), then insert the new `devices` row. The join flow must refuse to finish while the device still has the `device_id` found in the backup. An ordinary restore on the *same* device (§10.3) does none of this.

### 11.7 Clock-skew guard
- Village PCs often have a wrong clock, which breaks LWW and expiry alerts. After each successful push, read back one written doc's `sts` and compare with local time; if the difference is > 5 minutes, show a red dashboard alert "কম্পিউটারের তারিখ/সময় ভুল আছে — ঠিক করুন" and pause pushes of **master-data updates** (ledger inserts can still go) until fixed.

### 11.8 Quota guard (`sync/quota.ts`)
- Count reads/writes per Pacific-time day in `sync_state`. Soft limits: **15,000 writes**, **40,000 reads** per day. Above the limit, stop syncing until the next quota day and show "আজকের ফ্রি সীমা প্রায় শেষ — কাল আবার সিঙ্ক হবে". Initial upload of a large history is spread across days automatically.

### 11.9 Firebase setup (owner does this once; Claude Code writes `docs/FIREBASE_SETUP_BN.md` with screenshots-free numbered steps)
1. console.firebase.google.com → নতুন প্রজেক্ট (Analytics off).
2. Build → Firestore Database → Create (production mode, nearest region e.g. `asia-south1`).
3. Build → Authentication → Email/Password enable → Users → Add user (shop email + strong password).
4. Project settings → Your apps → Web app → copy config JSON.
5. Firestore → Rules → paste rules from **Appendix B** → Publish.
6. In the app: Settings → ক্লাউড সিঙ্ক → paste config → sign in → "সিঙ্ক চালু করুন".
- The app validates the config and runs a test write/read, showing clear Bangla errors for wrong password, rules not published, no internet.
- The config is stored in `app_settings` (it is not secret; the password is **not** stored — Firebase Auth persists the session token).

---

## 12. Security and safety

- Optional **PIN lock** (4–6 digits) on app open and after N minutes idle (default 10). Store `PBKDF2-SHA256(pin, salt, 200k)` via WebCrypto. "পিন ভুলে গেছেন" → requires Firebase sign-in (if sync set up) or shows the data folder so the owner can restore from backup.
- Firestore protected by rules (Appendix B) + Auth.
- No telemetry, no analytics, no external calls except Firebase (when enabled) and WhatsApp/tel links opened by the user.
- Single-instance plugin: second launch focuses the existing window (prevents two processes on one DB).
- All destructive operations are soft and reversible where possible; "void" instead of delete for transactions.

---

## 13. Testing strategy

- **Unit (Vitest, no DB):** money rounding, digits normalisation (Bangla ↔ English), phone normalisation, HLC ordering/receive, FEFO allocation (multiple batches, expired batches, NULL expiry, insufficient stock), `formatQty`, invoice number, alert computation from fixtures, date helpers in Asia/Dhaka (edge: 23:30 local = next day UTC+6 check).
- **Repository/integration (Vitest + better-sqlite3 adapter running the real migrations):** complete sale → stock and ledger correct; void sale restores everything; purchase → batches and payable; customer balance after payments; soft delete hides rows; every synced write produces exactly one outbox row.
- **Sync simulation:** two in-memory devices + a fake Firestore (in-memory map honouring the hlc rule) → concurrent sales on both, concurrent edits to the same product, out-of-order arrival of sale items before sale, restore-old-backup-then-pull. Final states must be identical on both devices.
- **Rust:** `cargo test` for `db_batch` rollback on error, migrations idempotency, backup → validate → restore round-trip.
- **Manual QA checklist** per phase in `PROGRESS.md` (Bangla rendering on all three OS, 1366×768 layout, keyboard flow in POS, print preview).
- Seed script `npm run seed:demo` creating ~300 products, 100 customers, 60 days of sales for demo and performance testing (must keep list screens < 100 ms).

---

## 14. Phases (build in this order)

Each phase ends with: green tests, builds, `PROGRESS.md` updated, Bangla summary to the owner.

### Phase 0 — Foundation
- [ ] Tauri 2 + React + TS strict + Vite + Tailwind + shadcn scaffold; ESLint + Prettier.
- [ ] Rust DB bridge (§4.2) with migrations runner and `0001_init.sql`; `Db` interface + Tauri impl + Node test impl.
- [ ] Domain utils: money, digits, phone, dates (Asia/Dhaka), hlc, uuid v7, search normaliser — with tests.
- [ ] Base repository helper that stamps sync columns and enqueues outbox in the same batch.
- [ ] i18n (bn default, en) with glossary keys; fonts bundled; font/size/digits settings applied through CSS variables.
- [ ] App shell: sidebar, top bar, routes with placeholder pages, toast, confirm dialog, `MoneyText`/`QtyText`/`DateText` components.
- [ ] Device identity (device_id, device_code 'A' by default) created on first run.
- **Accept:** app opens on Win/Mac/Linux dev builds, Bangla renders correctly in all 4 font options, switching language/font/size works instantly, tests pass.

### Phase 1 — Masters: companies, SRs, products, batches, customers
- [ ] Company CRUD (+ deactivate), SR CRUD inside company, visit days picker (week starts Saturday).
- [ ] Product CRUD on two separate menus/screens (মেডিসিন, ভ্যারাইটিজ) sharing one implementation, duplicate check, search with ranking, virtualised list, filters.
- [ ] Opening stock (batch + expiry MM/YYYY + qty + cost), product detail with batches & movements, stock adjustment, expired write-off.
- [ ] Customer CRUD, duplicate phone warning, search; sub-menu screens সব কাস্টমার / বাকি / ভিআইপি with the VIP toggle (the বাকি screen gets its payment actions in Phase 2).
- [ ] Alternatives (same generic) lookup.
- **Accept:** owner can enter 50 real products with batches and see correct stock and nearest expiry; Bangla/English digits both accepted in every number field.

### Phase 2 — Sales (POS) and dues
- [ ] POS screen per §8.3 with keyboard flow, FEFO allocation, loose/pack toggle, expired block, alternatives on out-of-stock.
- [ ] Sale save (atomic), invoice numbers (with counter repair, §7.5), holds, sales list, sale detail, void, copy-to-new.
- [ ] Customer return of some items (§7.4): cash refund or ledger credit.
- [ ] Customer ledger: sale due, receive payment, opening due, adjustment; promises; statement with running balance.
- [ ] WhatsApp reminder + call buttons; template in settings.
- [ ] Memo print (80 mm + A5).
- **Accept:** a sale with 5 items (one split across 2 batches, one loose) updates stock and dues correctly; void restores both; a 3-item sale can be done in < 20 s with keyboard only.

### Phase 3 — Backup, restore, setup wizard, PIN
- [ ] Backup to chosen folder (auto + manual), retention, pen-drive backup, backup chip and warnings.
- [ ] Validate + restore flow with pre-restore safety copy.
- [ ] CSV full export (ZIP).
- [ ] First-run setup wizard (§8.11, except the "join existing shop" path → Phase 7).
- [ ] PIN lock + idle lock.
- [ ] `docs/BACKUP_GUIDE_BN.md` (Google Drive for Desktop install, choosing the folder, pen drive, how to restore, Linux note).
- **Accept:** delete the DB file manually → restore from backup → all data back; backup while a sale is being saved never produces a corrupt file (integrity_check ok).
- 👉 After Phase 3 the shop can start using the app for real.

### Phase 4 — Dashboard, alerts, notifications
- [ ] `computeAlerts` with all alert types in §8.2, dismissals, deep links to filtered lists.
- [ ] Today's numbers on dashboard.
- [ ] Daily summary OS notification at configured time; tray/minimise; optional autostart.
- **Accept:** fixtures with expiring batches, low stock, promises today, SR visit today and an expiring licence all show correctly and the notification fires once.

### Phase 5 — Purchases, SR orders, company payable
- [ ] Purchase entry per §8.5 creating batches and movements, free qty, price update checkbox.
- [ ] Supplier ledger: purchase due, payments, return to company, opening payable.
- [ ] Order list per company (suggested qty, print, copy, WhatsApp to SR).
- [ ] Purchase void rules.
- **Accept:** purchase of 10 lines updates stock, batches and payable; order list for an SR-visit-day company is correct.

### Phase 6 — Cash book, reports, licences, import
- [ ] Cash entries, day cash view, cash reconciliation.
- [ ] All reports in §8.9 with print + CSV export.
- [ ] Licences CRUD + alerts.
- [ ] **CSV import** for products (with opening stock) and customers (with opening due) using templates in `docs/templates/` (Appendix C); preview + error rows before commit; Bangla/English headers both accepted.
- [ ] Stock count ("স্টক মিলান") mode.
- **Accept:** importing 2,000 products from CSV takes < 30 s and reports errors per row; profit report matches hand-calculated fixture.

### Phase 7 — Cloud sync
- [ ] Firebase init from stored config, sign-in screen, sign-out, connection test.
- [ ] Push/pull engine (§11.4–11.5), HLC receive, outbox backoff, `onSnapshot` optional.
- [ ] Sync status chip, "এখনই সিঙ্ক", sync log screen (last 100 events, errors in Bangla).
- [ ] Clock-skew guard, quota guard.
- [ ] Join-existing-shop flow (§11.6) incl. restore-then-delta path; device code allocation; reset of the copied device identity (§11.6 step 5).
- [ ] Firestore rules file + `docs/FIREBASE_SETUP_BN.md`.
- [ ] Sync simulation tests (§13).
- **Accept:** two devices offline for a day each make sales and edit the same customer; after both come online, both show identical stock, dues and customer data; quota counters stay under limits.

### Phase 8 — Packaging and release
- [ ] App icon, name, version, `tauri.conf.json` bundle settings (Windows NSIS installer, macOS dmg (universal), Linux AppImage + deb).
- [ ] Windows installer bundles the **offline WebView2 installer** (`bundle.windows.webviewInstallMode = { "type": "offlineInstaller" }`, about 130 MB larger) so it installs on a Windows 10 PC with no internet.
- [ ] GitHub Actions workflow building all three on tag push and attaching to a GitHub Release (draft).
- [x] `plugin-updater` with GitHub Releases (owner asked for it in 0.2.0): ask-first, backup-first, signed updates; the only network call besides sync.
- [ ] `docs/INSTALL_BN.md`: how to install on each OS, including the unsigned-app warnings (Windows SmartScreen → "More info → Run anyway"; macOS → right-click → Open / System Settings → Privacy & Security → Open Anyway) and minimum OS versions (Windows 10+, macOS 10.15+, Ubuntu 22.04+).
- **Accept:** fresh install on each OS opens the setup wizard (on Windows 10 with the internet switched off); uninstall/reinstall keeps the data folder.

---

## 15. Decisions already made (use these, don't ask)

| Topic | Decision |
|---|---|
| Shop name (pre-filled in shop_profile & memo header) | Barakah Store · বারাকাহ স্টোর |
| Default language / font / size / digits | বাংলা · Noto Serif Bengali · 15 px (মাঝারি) · বাংলা অঙ্ক |
| Hijri date | Calculated calendar minus 1 day by default (local moon sighting); adjustable −2…+2 in Settings |
| Currency | BDT only, symbol ৳, integer paisa |
| Expiry warn days | 7 (danger list) and 30 (info list) |
| Expired stock at POS | Hard block (setting can relax to "confirm") |
| Overselling | Allowed with confirm |
| Sale total rounding | Round to nearest taka, ON |
| Walk-in customer | "নগদ কাস্টমার", cannot carry due |
| Invoice format | `<device_code>-<000001>` per device |
| Conflict rule | LWW per row by HLC; ledgers append-only |
| Auth | One shop account (email/password) for all devices |
| Backup retention | 30 files per device |
| Notification time | 09:00 Asia/Dhaka |
| Week start | Saturday |
| Barcode | Optional field + scanner works as keyboard input in POS search; no barcode printing |
| Multi-user / roles | Not in v1 |
| VAT / tax | Not in v1 |
| SMS | Not in v1 (costs money); WhatsApp links only |
| Product images | Not in v1 (keeps Firestore small) |

## 16. Out of scope for v1 (do not build unless asked)
Multi-shop, employee roles/permissions, VAT invoices, SMS gateway, online ordering, barcode label printing, medicine master database download, mobile app (Tauri can target Android later from the same code), accounting double-entry, e-commerce.

---

## 17. Mobile banking service (bKash, Nagad, Rocket) — added 2026-11-28

The shop also works as a mobile-banking agent. Flexiload (mobile recharge) is a separate service with its own plan later; do not build it here.

**Owner's decisions**
- Both **agent** and **personal** accounts. Send money (a customer sending through the shop to someone else's number) can be recorded from either (changed 2026-11-29 at the owner's request): from an agent account the provider treats it as a cash in to that number, so it earns the cash-in commission and normally has no provider fee; from a personal account it has the provider's fee and no commission.
- One shop number is normally used for every account; a new wallet's number is pre-filled with it.
- A **separate cash drawer** for mobile banking. "ক্যাশ হিসাব" has three sub-menus: দোকানের ক্যাশ · মোবাইল ব্যাংকিং ক্যাশ · মোট ক্যাশ.
- Customers may be given credit; the providers' agents (DSR) may give float on credit.

**Model** (migration `0006_mfs.sql`)
- `mfs_accounts` (synced master): one wallet = provider + account type + number, with commission rates (paisa per ৳1,000) and an optional low-balance level.
- `mfs_transactions` (synced, **append-only**): each row says how the wallet (`wallet_delta`) and the mobile-banking drawer (`cash_delta`) changed. Types: `cash_in`, `cash_out`, `send_money`, `b2b_buy`, `b2b_return`, `commission`, `adjustment`, `transfer`.
- Balances are sums (`v_mfs_wallet_balance`; the drawer is `SUM(cash_delta)`), never stored. A mistake is cancelled by a reversal row (`void_of`); nothing is edited.

| Transaction | Wallet | Mobile-banking drawer |
|---|---|---|
| ক্যাশ ইন | − amount | + amount + charge − due |
| ক্যাশ আউট | + amount | − amount + charge |
| সেন্ড মানি | − (amount + provider fee) | + amount + charge − due |
| কমিশন | + amount | — |
| ব্যালেন্স মিলান / ক্যাশ মিলান | ± difference | ± difference |
| ক্যাশ স্থানান্তর | — | ± amount (the shop drawer moves the opposite way) |

- **Customer credit:** the unpaid part is a `customer_ledger` row (`adjustment`, `ref_type = 'mfs_txn'`), so it joins the customer's ordinary বাকি and is collected with "বাকি জমা". That collection lands in the **shop** drawer; move it with a cash transfer if the notes are kept apart.
- **Transfers** between the drawers are one `mfs_transactions` row; `cashFlow` reads it as `fromMfs` / `toMfs` for the shop drawer.
- The wallet may not go below zero unless the owner confirms (the app's balance can lag behind the real one until "ব্যালেন্স মিলান").

**Steps**
1. **Wallets and transactions** — accounts, new-transaction screen, list with totals and cancel, wallets page (match balance, add commission), the three cash sub-menus. *(built)*
2. **Agents and float** — the providers' distributors as companies and their DSRs as SRs; buying and returning e-money, on cash or credit, through the existing payable ledger and statements. *(built: migration `0007_mfs_agents.sql`; a distributor is a company with `mfs_provider` set; later cash settlements use ledger method `mfs_cash` and the mobile-banking drawer)*
3. **Control and earnings** — low-balance notices in the bell and ticker, dashboard card, per-customer daily limit warnings, reports (daily/monthly per provider, commission estimated vs received, the register), customer page tab. *(built; the limit is a per-computer setting and only warns)*

---

## 18. Flexiload (mobile recharge) — added 2026-11-28

The shop recharges customers' mobile numbers from its retailer balance with each operator. The owner asked for it to be designed and built on Claude's recommendation, without questions; the choices below are those recommendations.

**Decisions**
- **Operators:** গ্রামীণফোন, রবি, এয়ারটেল, বাংলালিংক, টেলিটক, অন্যান্য. The list lives in the app (`RECHARGE_OPERATORS`), not in a database CHECK.
- **Cash goes to the shop drawer**, not to a third drawer. A recharge is a small retail sale; the mobile-banking drawer exists because that cash is float for other people's money. The shop cash book shows "ফ্লেক্সিলোড রিচার্জ থেকে" and "লোড কিনতে দেওয়া".
- **Operator is guessed from the number** (017/013 GP, 018 Robi, 016 Airtel, 019/014 Banglalink, 015 Teletalk) and can always be changed, because numbers move between operators.
- **Profit is the commission.** Each account has a rate (paisa per ৳1,000). A recharge records an estimated commission; buying load pre-fills "load received = cost + commission".
- **Customer credit** joins the customer's ordinary বাকি (`customer_ledger`, `ref_type = 'recharge_txn'`).
- **Distributors are companies** with `recharge_operator` set; their SRs bring the load. Load bought on credit goes on the ordinary payable ledger and is paid with the normal "টাকা পরিশোধ" (shop drawer).
- Low balance only warns and asks; it never blocks (the app's count can lag the operator's).
- Cancelling an entry reverses the app's figures only. The operator does not return a recharge; the dialog says so.

**Model** (migration `0009_recharge.sql`)
- `recharge_accounts` (synced master): operator, retailer number, rate, low-balance level.
- `recharge_transactions` (synced, **append-only**): `recharge`, `buy`, `adjustment`; `balance_delta` (load) and `cash_delta` (shop drawer); reversal rows via `void_of`.
- `v_recharge_balance`; `companies.recharge_operator`.

| Entry | Load | Shop cash |
|---|---|---|
| রিচার্জ | − amount | + amount − due |
| লোড কেনা | + load received | − paid now (rest is payable) |
| ব্যালেন্স মিলান | ± difference | — |

**Screens**
- ফ্লেক্সিলোড → নতুন রিচার্জ (number, amount, quick amounts, the number's earlier recharges) · রিচার্জ লিস্ট (period totals, search, cancel) · ব্যালেন্স ও লোড কেনা (accounts, buy load, match balance, recent purchases).
- কোম্পানি ও এসআর → ফ্লেক্সিলোড.
- Dashboard card, low-balance alert (`rechargeLow`), customer-page section, two reports (by day / month / operator, and the register).

---

## 19. Phone bridge (optional) — added 2026-11-28

A phone on the shop's own Wi-Fi can help with Flexiload and mobile banking. It is **off by default** and the app works fully without it.

**The owner's rule: software reduces the work, a person takes the final action.**
- The app never dials, never sends money, and never stores a PIN.
- For a recharge, the phone only gets the code ready in its dialler; the shopkeeper checks it, adds the PIN and presses call.
- For an SMS, the app only suggests what the message says; nothing is recorded until the shopkeeper opens it and saves.

**How it works**
- `src-tauri/src/bridge.rs`: a tiny HTTP server on the LAN (default port 17872), started only when the setting is on. Every address begins with `/b/<pairing code>`; anything else is refused. Nothing goes to the internet.
- The phone needs **no app**: it opens the page in its browser (QR code in Settings). The page shows what is waiting to dial (`tel:` link) and has a box to paste an SMS.
- `bridge_inbox` (migration `0010_phone_bridge.sql`, local, not synced): SMS texts waiting for a person; the same text is kept once.
- `domain/smsParse.ts`: picks out provider, kind, amount, number, TrxID, balance when it recognises them. The wording belongs to the providers and changes, so it is a suggestion only.
- `recharge_accounts.dial_template`: the shop's own recharge code with `{number}`, `{amount}`, `{pin}`. The code sent to the phone stops where `{pin}` begins.

**Nothing has to be known up front**
- Wallet and recharge account numbers are optional and can be added later; a typed number must be a valid mobile number, and a recharge account warns when the number's prefix belongs to another operator.
- The dial code is optional per account; the form shows a sample of the filled code.
- The phone is paired whenever it is ready; "ফোনে পরীক্ষা পাঠান" sends a harmless test item to verify the pairing.

**Not built**
- Reading SMS automatically needs a small Android app (the browser cannot read SMS): see §20. Until it is installed: paste on the phone page or on the PC.
- Fully automatic dialling: deliberately left out.

---

## 20. Android helper app (optional) — added 2026-11-29

A small Android app that does the two things the phone page in the browser cannot: read mobile-banking and recharge SMS by itself, and keep the "code to dial" in front of the shopkeeper without opening a browser. It is a **helper for the phone bridge (§19)**, not a mobile version of the shop app: no sales, no dashboard, no cloud sync.

**The owner's rule of §19 still holds: software reduces the work, a person takes the final action.** The app never calls, never sends money, never stores or types a PIN. It only opens the phone's dialler with the code ready.

### 20.1 What it does (and nothing more)
1. **Pairing.** Scan the QR code shown in Settings → phone bridge (`http://<ip>:<port>/b/<pairing code>/`). The app checks it with `GET …/api/hello` and remembers the address and code.
2. **SMS to the PC.** When an SMS arrives from a sender on the list, the app sends `{ sender, body, at }` to `POST …/api/sms`. It lands in the SMS inbox (§19); nothing is recorded until a person opens it and saves.
3. **Code to dial.** The app asks `GET …/api/pending`; a waiting item is shown as a notification and in the app. One tap opens the dialler with the code (`ACTION_DIAL`); the person chooses the SIM, adds the PIN and presses call. Then the app tells the PC with `POST …/api/done`.
4. **Status screen.** Connected or not, the PC's address, last message sent, how many are waiting to be sent, a "send a test" button, and "scan again".

### 20.2 Rules
- **Only the shop's Wi-Fi, with one exception.** The app talks to the PC and sends nothing about the shop anywhere else. No account, no analytics. The one use of the internet (owner's decision, 2026-11-30): once a day when the app is opened, and when the owner asks, it asks GitHub Releases whether a newer `barakah-helper-<version>-release.apk` exists, shows a notice, and on "আপডেট করুন" downloads that file and hands it to Android's installer. Nothing is sent but the request itself. The person confirms the install; Android refuses a file not signed with the same key.
- **Which messages leave the phone.** Only messages whose sender is on the list: bKash, Nagad, Rocket (DBBL), Upay and the other providers of §17, and the four operators (Grameenphone, Robi/Airtel, Banglalink, Teletalk) for recharge confirmations. The owner can switch a sender off and add one. Every other message stays on the phone.
- **Never an OTP.** A message that looks like a one-time code or verification code (OTP, verification code, "do not share", ভেরিফিকেশন কোড, ওটিপি, পিন) is not sent, even from a listed sender. This check has tests.
- **Nothing is lost.** If the PC is off or the phone is away from the shop, messages wait on the phone (at most 500, at most 7 days) and are sent when the PC answers again. The PC keeps the same text once, so sending twice is harmless. `at` carries the time the phone received it.
- **Dual SIM.** SMS from both SIMs are read. For dialling, the dialler's own SIM chooser is used; the app does not pick a SIM.
- **Bangla first**, English available, the same glossary. Every number shown in the owner's chosen digits.

### 20.3 How it is built
- Folder `android/` in this repository. Native Kotlin, one module, no Google Play services. Minimum Android 8 (API 26), built for the newest Android.
- Permissions: `RECEIVE_SMS`, `INTERNET` (for the local network only; clear-text HTTP allowed only to private addresses), `POST_NOTIFICATIONS`, `CAMERA` (QR scan), `FOREGROUND_SERVICE`. **No** `CALL_PHONE`, `READ_SMS`, `SEND_SMS`, contacts or location.
- A foreground service with a small permanent notification keeps the "code to dial" check alive; SMS arrive through a manifest receiver, which Android delivers even when the app is not running.
- Works across brands: the first-run screen asks to switch off battery saving for this app and links to the phone's own setting; the Bangla guide lists the extra "auto-start" switch for Xiaomi, Oppo, Vivo, Realme, Samsung and Tecno/Infinix.
- If the PC cannot be reached at the saved address, the app says so plainly and offers "scan again". (The PC's address changes when the router restarts unless the router gives it a fixed one; the guide explains how.)
- Installed from an APK file, signed with the shop's own key. Not on Google Play (Play restricts apps that read SMS).

### 20.4 Steps
| Step | Built | Accept |
|---|---|---|
| 1. PC side | `/api/hello`; `/api/sms` keeps `at`; the inbox files a message under that time when it is believable | Rust and Vitest tests |
| 2. App skeleton | Project, pairing by QR, status screen, test button, Bangla/English | Phone shows "connected"; the PC shows "phone connected" |
| 3. SMS | Receiver, sender list, OTP filter, waiting list with retry | A real bKash SMS is in the PC inbox within seconds; with the PC off it arrives after the PC is back; an OTP never arrives |
| 4. Dial | Service, notification, open dialler, mark done | A recharge saved on the PC opens the dialler with the right code |
| 5. Packaging | Signed APK, `docs/ANDROID_HELPER_BN.md`, APK attached to the GitHub release | The APK installs from the file on the shop's phone |

### 20.5 Not in this app
Selling, stock, dues, reports, cloud sync, automatic calling, reading old SMS from the phone's inbox, sending SMS, iPhone.

---

## 21. Faster selling — added 2026-11-30

Four ways to put an item in the cart with less typing. Built in this order, cheapest and surest first. After each one the owner times a three-item sale; what is not really faster is dropped.

**The rule of §19 holds for all of them: software suggests, a person confirms.** Nothing from a phone or a microphone goes into the cart by itself.

### 21.1 Quick buttons (PC)
- A row of buttons on the POS, under the search box, for the products sold most often. One click, or `Alt+1` … `Alt+9`, `Alt+0`, adds the product exactly as picking it from the search does.
- By itself the row holds the products that appeared on the most memos in the last 30 days. The owner can pin a product (it stays, first in the row) and remove one (it does not come back by itself). At most ten buttons.
- Pins and removals are kept per computer (`app_settings`: `pos_quick_pinned`, `pos_quick_hidden`), not synced.

### 21.2 Sell by money (PC)
- The unit button of a cart line gets a third choice, `৳`: the cashier types the money and the app works out the quantity. Offered wherever single units may be sold.
- Goods kept by weight or volume (small unit গ্রাম or মি.লি.): the quantity is rounded UP to the next gram or ml and the line is charged exactly the money typed ("৳20 worth of lentils" is 143 gm for ৳20.00). The shop gives away less than one gram; the customer is never short.
- Goods counted in pieces: as many whole pieces as the money buys, charged at their own price (৳20 of a ৳3 item is 6 pieces for ৳18). The line shows what it came to.
- The repository works the quantity out again from the money when saving; the screen is not trusted.

### 21.3 Barcode (PC, then the helper app)
- A scanned code that is exactly one product's barcode goes straight into the cart: no list, no second Enter.
- Product form: "scan to fill" for the barcode field.
- Helper app: "Scan to sell" uses the phone camera and sends the code to the POS that is open on the PC, so barcodes can be tried before a scanner is bought.

### 21.4 Voice from the phone (helper app + PC) — a trial first
- Hold-to-talk in the helper app; Android's own speech recognition turns Bangla speech into text (needs the microphone permission; whether it works without internet depends on the phone).
- The text goes to the PC over the phone bridge and fills the POS search box, which shows its usual sounds-like matches. The cashier picks with Enter.
- Only if the trial is faster for the owner: quantity and unit words ("দুই পাতা", "দেড় কেজি", "আধা লিটার") are understood and filled in on the line.

### 21.4a Voice and QR labels — added 2026-11-30 (owner's request)
- **English names said in Bangla.** The phone hears "হুইল ওয়াশিং পাউডার" for "Wheel Washing Powder"; the vowels differ, so the sounds-like key missed it. Product search (sale screen, product lists, purchase screen) also matches on the consonants alone, each word in any order ("হুইল পাউডার", "পাউডার হুইল"). It ranks last, after exact and sounds-like matches, and whole-word matches before word starts.
- **Language switch** in the helper app: "বাংলায় বলব" (bn-BD, default) or "ইংরেজিতে বলব" (en-IN), remembered on the phone.
- **Tap, not hold:** "বলা শুরু করুন" starts; while listening, a live box (pulsing red dot that grows with the voice, the words as they are heard) above "বাতিল" (send nothing, left) and "পাঠান" (stop now and send, right; shows "পাঠাচ্ছি…" until the words come back). It also sends by itself when the person stops speaking. Android's speech service cannot pause. The microphone is switched off when the app leaves the screen.
- **QR label for every product** (medicine and variety): holds `BKS-P:<product id>`, so it keeps working after a rename or a new barcode. Product page → "QR কোড" shows it and prints 1 label or a full A4 sheet (28); product lists → "QR লেবেল প্রিন্ট" prints one label per product listed (search/filter first to print fewer). A label shows the code, name, Bangla name and MRP. Each row of the medicine and variety tables has a QR button too: the code opens over the list, to scan from the screen or print one label. The helper app's scan button reads barcodes and QR; a 2D scanner at the PC works too. Found exactly like a barcode: straight into the cart.

### 21.5 Shared: phone → POS
21.3 and 21.4 use one new channel of the phone bridge: `POST /b/<code>/api/pos` with `{ kind: "barcode" | "voice", text }`, collected by the PC like SMS are. It is only acted on while the POS screen is open; otherwise it is dropped.

### 21.6 Not in this section
A product list on the phone, selling from the phone, automatic adding without confirmation, speech recognition on the PC.

---

## 22. Ideas for later — noted 2026-11-30 (do not build until the owner asks)

Gaps found by looking at how a rural Bangladeshi medicine + variety shop runs. None of these exists yet (checked in the code on 2026-11-30). The owner will choose which to build and when; each needs its own PLAN section before work starts. Recommended first: 22.1–22.4.

**Most valuable**
- **22.1 Monthly-medicine customers (refill reminders).** Regular diabetes / blood-pressure / heart patients buy the same medicines each month. Remember "this customer takes these medicines every N days"; the dashboard lists who is due this week; one click refills the last order into the POS cart (still confirmed by the cashier, §21).
- **22.2 Dose on the memo / packet ("১+০+১, খাওয়ার পরে").** A quick dose picker on a sale line (morning–noon–night, before/after food, days), printed on the memo or a small sticker. Saves hand-writing on every packet and avoids mistakes for older customers.
- **22.3 Services as items.** Injection push, blood-pressure check, sugar test, saline, dressing: sold on the memo with a price but no stock, and counted in sales and profit.
- **22.4 Limited login for a shop helper.** A second PIN that can only sell and take due payments: no profit figures, company dues, void, delete or price changes. (Was out of scope for v1 in §16.)

**Local customs**
- **22.5 হালখাতা.** Around পহেলা বৈশাখ: print invitation cards for every customer with a due, a "হালখাতা day" collection report, an option to settle old small amounts.
- **22.6 Wholesale price (পাইকারি দাম).** A second price per product for cartons sold to small shops and hawkers, chosen per sale or per customer.
- **22.7 SMS reminders from the shop's own SIM.** For customers on feature phones (no WhatsApp): the Android helper sends the due reminder as an ordinary SMS from its own SIM, no gateway and no cost. Needs the SEND_SMS permission, which the helper deliberately does not have (§20.2), so it is the owner's decision.
- **22.8 হাওলাত খাতা.** Money lent to or borrowed from neighbours and relatives who are neither customers nor companies, kept apart from the cash book.

**Compliance (medicine)**
- **22.9 Prescription register.** For products marked "প্রেসক্রিপশন লাগবে" (antibiotics etc.): patient, doctor and date on the sale, and a printable register for a DGDA inspection.
- **22.10 Starting list of Bangladeshi medicines.** A bundled offline list of common brands with generic, strength, form and company, to pick from instead of typing each product at setup. (Out of scope for v1 in §16.)

---

## Appendix A — Glossary (bn / en). Use exactly these labels.

| key | বাংলা (UI) | English |
|---|---|---|
| dashboard | ড্যাশবোর্ড | Dashboard |
| todayAlerts | আজকের সতর্কতা | Today's alerts |
| sale / newSale | বিক্রি / নতুন বিক্রি | Sale / New sale |
| memo | মেমো | Memo |
| products | পণ্য | Products |
| medicine | মেডিসিন | Medicine |
| variety | ভ্যারাইটিজ | Variety |
| stock | স্টক | Stock |
| stockLow / stockOut | স্টক কম / স্টক শেষ | Low stock / Out of stock |
| reorderLevel | সর্বনিম্ন স্টক | Reorder level |
| batch | ব্যাচ | Batch |
| expiry | মেয়াদ | Expiry |
| expiryDate | মেয়াদ শেষের তারিখ | Expiry date |
| expired | মেয়াদোত্তীর্ণ | Expired |
| mrp | এমআরপি | MRP |
| purchasePrice | কেনা দাম | Purchase price |
| genericName | জেনেরিক নাম | Generic name |
| strength | পাওয়ার | Strength |
| dosageForm | ধরন | Form |
| tablet / capsule / syrup / injection / drop / cream | ট্যাবলেট / ক্যাপসুল / সিরাপ / ইনজেকশন / ড্রপ / ক্রিম | Tablet / Capsule / Syrup / Injection / Drop / Cream |
| strip / piece / box / bottle / packet | পাতা / পিস / বক্স / বোতল / প্যাকেট | Strip / Piece / Box / Bottle / Packet |
| rack | তাক | Rack |
| rxRequired | প্রেসক্রিপশন লাগবে | Prescription required |
| alternatives | বিকল্প ব্র্যান্ড | Alternative brands |
| purchase | মাল কেনা | Purchase |
| freeQty | ফ্রি | Free qty |
| company | কোম্পানি | Company |
| sr | এসআর | SR |
| visitDays | আসার দিন | Visit days |
| orderList | অর্ডার লিস্ট | Order list |
| customer | কাস্টমার | Customer |
| walkIn | নগদ কাস্টমার | Walk-in customer |
| due | বাকি | Due |
| receiveDue | বাকি জমা নিন | Receive due |
| mfs | মোবাইল ব্যাংকিং | Mobile banking |
| recharge | ফ্লেক্সিলোড | Flexiload |
| rechargeNew / rechargeList | নতুন রিচার্জ / রিচার্জ লিস্ট | New recharge / Recharges |
| buyLoad | লোড কিনুন | Buy load |
| wallet | ওয়ালেট | Wallet |
| cashIn / cashOut / sendMoney | ক্যাশ ইন / ক্যাশ আউট / সেন্ড মানি | Cash in / Cash out / Send money |
| matchBalance | ব্যালেন্স মিলান | Match balance |
| cashShop / cashMfs / cashTotal | দোকানের ক্যাশ / মোবাইল ব্যাংকিং ক্যাশ / মোট ক্যাশ | Shop cash / Mobile banking cash / Total cash |
| payment | পেমেন্ট | Payment |
| paid | জমা | Paid |
| advance | অগ্রিম | Advance |
| promiseDate | কবে দিবে | Promised date |
| creditLimit | বাকির সীমা | Credit limit |
| statement | খতিয়ান | Statement |
| payable | কোম্পানির পাওনা | Payable |
| cash / cashBook | ক্যাশ / ক্যাশ হিসাব | Cash / Cash book |
| income / expense | আয় / খরচ | Income / Expense |
| profit | লাভ | Profit |
| discount | ছাড় | Discount |
| total / subtotal | মোট / সাবটোটাল | Total / Subtotal |
| report | রিপোর্ট | Report |
| settings | সেটিংস | Settings |
| backup / restore | ব্যাকআপ / রিস্টোর | Backup / Restore |
| sync / syncNow | সিঙ্ক / এখনই সিঙ্ক | Sync / Sync now |
| notification | নোটিফিকেশন | Notification |
| license | লাইসেন্স | Licence |
| void | বাতিল | Void |
| save / cancel / edit / delete | সেভ করুন / বাতিল / এডিট / ডিলিট | Save / Cancel / Edit / Delete |
| search | খুঁজুন | Search |
| print | প্রিন্ট | Print |
| import / export | ইমপোর্ট / এক্সপোর্ট | Import / Export |
| stockCount | স্টক মিলান | Stock count |
| adjustment | সমন্বয় | Adjustment |
| hold | হোল্ড | Hold |
| bkash / nagad / rocket | বিকাশ / নগদ / রকেট | bKash / Nagad / Rocket |
| customerReturn | ফেরত নিন | Take return |
| returnCredit | ফেরতের জমা | Return credit |
| tube / carton | টিউব / কার্টন | Tube / Carton |
| font / fontSize | ফন্ট / লেখার সাইজ | Font / Text size |
| systemFont | সিস্টেম ফন্ট | System font |
| digits | সংখ্যা দেখান | Show numbers as |
| syncOff | সিঙ্ক চালু নেই | Sync is off |
| deviceName / deviceCode | কম্পিউটারের নাম / ডিভাইস কোড | Computer name / Device code |
| dataFolder | ডেটা ফোল্ডার | Data folder |
| select | সিলেক্ট করুন (never বাছুন) | Select / Choose |
| useFor | কী কাজে লাগে | Used for |
| vip | ভিআইপি | VIP |
| theme / themeLight / themeDark | থিম / লাইট (সাদা) / ডার্ক (কালো) | Theme / Light / Dark |
| roundOff | খুচরা সমন্বয় | Rounding |
| loosePrice | খুচরা দাম | Single-piece price |
| kg / litre / sack / dozen | কেজি / লিটার / বস্তা / ডজন | kg / litre / sack / dozen |
| stockNegative | স্টক শূন্যের নিচে (গুনে মিলান) | Stock below zero (count it again) |
| cashShort / cashOver | ক্যাশ কম / ক্যাশ বেশি | Cash short / Cash over |
| shopCosts | দোকানের খরচ | Shop costs |
| monthlyCosts | মাসিক খরচ | Monthly costs |
| fixedCosts | স্থায়ী খরচ | Fixed costs |
| deposit | জামানত | Security deposit |
| productQr | QR কোড (পণ্যের QR লেবেল) | QR code (product QR label) |

Rule of thumb: if a rural shopkeeper would say the English word (মেডিসিন, স্টক, রিপোর্ট, মেমো, ব্যাকআপ), write it in Bangla script; if a natural everyday Bangla word exists (বাকি, মেয়াদ, লাভ, খরচ, ছাড়, তাক), use it.

## Appendix B — Firestore security rules

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function isOwner(shopUid) {
      return request.auth != null && request.auth.uid == shopUid;
    }
    match /shops/{shopUid} {
      allow read, write: if isOwner(shopUid);

      match /records/{recId} {
        allow read: if isOwner(shopUid);
        allow create: if isOwner(shopUid)
          && request.resource.data.keys().hasAll(['t','id','d','hlc','dev','del','sts'])
          && request.resource.data.sts == request.time;
        allow update: if isOwner(shopUid)
          && request.resource.data.hlc > resource.data.hlc
          && request.resource.data.sts == request.time;
        allow delete: if false;
      }
    }
    match /{document=**} { allow read, write: if false; }
  }
}
```

## Appendix C — CSV import templates

`products.csv` (Bangla or English headers accepted; one row = one product + optional opening batch):

| kind | name | name_bn | company | generic_name | strength | dosage_form | base_unit | pack_unit | units_per_pack | mrp_per_pack | purchase_price_per_pack | reorder_level | rack | batch_no | expiry (MM/YYYY or YYYY-MM-DD) | opening_qty_packs | opening_qty_loose |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| medicine | Napa | নাপা | Beximco | Paracetamol | 500 mg | tablet | pcs | strip | 10 | 12 | 10.20 | 50 | তাক ১ | B2311 | 08/2027 | 20 | 0 |
| variety | Lux Soap 100g | লাক্স সাবান | Unilever | | | | piece | | 1 | 60 | 52 | 6 | তাক ৭ | | | 24 | 0 |

`customers.csv`: `name, phone, village, address, father_or_ref, credit_limit, opening_due, note`.

Companies are auto-created from the `company` column if missing (with confirm in the preview).
