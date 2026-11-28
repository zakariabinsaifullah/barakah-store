-- More mobile-banking providers (Upay, SureCash, mCash, …). The list now lives in the app
-- (`MFS_PROVIDERS`), so the fixed CHECK on mfs_accounts.provider is dropped. SQLite cannot drop
-- a CHECK in place: the table is rebuilt with the same rows.
DROP VIEW v_mfs_wallet_balance;

CREATE TABLE mfs_accounts_new (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  provider TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('agent','personal')),
  number TEXT NOT NULL,
  label TEXT,
  cash_in_rate INTEGER NOT NULL DEFAULT 0,
  cash_out_rate INTEGER NOT NULL DEFAULT 0,
  low_alert INTEGER,
  is_active INTEGER NOT NULL DEFAULT 1, note TEXT
);
INSERT INTO mfs_accounts_new
  SELECT id, created_at, updated_at, hlc, device_id, deleted, provider, account_type, number,
         label, cash_in_rate, cash_out_rate, low_alert, is_active, note
  FROM mfs_accounts;
DROP TABLE mfs_accounts;
ALTER TABLE mfs_accounts_new RENAME TO mfs_accounts;

CREATE VIEW v_mfs_wallet_balance AS
  SELECT a.id AS account_id,
         COALESCE(SUM(CASE WHEN t.deleted = 0 THEN t.wallet_delta END), 0) AS balance
  FROM mfs_accounts a LEFT JOIN mfs_transactions t ON t.account_id = a.id
  WHERE a.deleted = 0
  GROUP BY a.id;
