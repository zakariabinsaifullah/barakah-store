-- Mobile banking service (bKash, Nagad, Rocket): PLAN §17.
-- Wallets hold e-money; every transaction moves value between a wallet and the mobile-banking
-- cash drawer. Balances are never stored: they are sums over mfs_transactions.

CREATE TABLE mfs_accounts (                   -- one wallet: a provider + agent/personal account
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  provider TEXT NOT NULL CHECK (provider IN ('bkash','nagad','rocket','other')),
  account_type TEXT NOT NULL CHECK (account_type IN ('agent','personal')),
  number TEXT NOT NULL,                       -- the shop's own number (may be the same for all)
  label TEXT,
  cash_in_rate INTEGER NOT NULL DEFAULT 0,    -- commission, paisa earned per ৳1,000
  cash_out_rate INTEGER NOT NULL DEFAULT 0,
  low_alert INTEGER,                          -- warn when the wallet falls below this (paisa)
  is_active INTEGER NOT NULL DEFAULT 1, note TEXT
);

CREATE TABLE mfs_transactions (               -- append-only; a mistake is cancelled by a reversal row
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  account_id TEXT,                            -- NULL = only the cash drawer is involved
  txn_type TEXT NOT NULL CHECK (txn_type IN
    ('cash_in','cash_out','send_money','b2b_buy','b2b_return','commission','adjustment','transfer')),
  amount INTEGER NOT NULL,                    -- face value, always positive (paisa)
  wallet_delta INTEGER NOT NULL DEFAULT 0,    -- + = more e-money in the wallet
  cash_delta INTEGER NOT NULL DEFAULT 0,      -- + = more cash in the mobile-banking drawer
  charge INTEGER NOT NULL DEFAULT 0,          -- extra taken from the customer in cash
  fee INTEGER NOT NULL DEFAULT 0,             -- what the provider took from the wallet
  commission_est INTEGER NOT NULL DEFAULT 0,  -- estimated from the account's rate
  due_amount INTEGER NOT NULL DEFAULT 0,      -- part not paid yet (customer or agent credit)
  customer_id TEXT, customer_phone TEXT, trx_id TEXT,
  company_id TEXT, sr_id TEXT,                -- the provider's distributor and its agent (DSR)
  void_of TEXT,                               -- this row reverses that transaction
  txn_at TEXT NOT NULL, note TEXT
);
CREATE INDEX ix_mfs_txn_at ON mfs_transactions(txn_at);
CREATE INDEX ix_mfs_txn_account ON mfs_transactions(account_id, txn_at);
CREATE INDEX ix_mfs_txn_customer ON mfs_transactions(customer_id);
CREATE INDEX ix_mfs_txn_void ON mfs_transactions(void_of);

CREATE VIEW v_mfs_wallet_balance AS
  SELECT a.id AS account_id,
         COALESCE(SUM(CASE WHEN t.deleted = 0 THEN t.wallet_delta END), 0) AS balance
  FROM mfs_accounts a LEFT JOIN mfs_transactions t ON t.account_id = a.id
  WHERE a.deleted = 0
  GROUP BY a.id;
