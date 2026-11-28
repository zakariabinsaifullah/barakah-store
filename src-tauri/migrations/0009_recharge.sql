-- Flexiload (mobile recharge) service: PLAN §18.
-- A recharge account is the retailer balance with one operator. Each transaction says how that
-- balance and the shop cash drawer changed. Balances are sums, never stored.
-- No CHECK lists on purpose: operators and types live in the app, so adding one needs no rebuild.

-- A company with an operator here is a recharge distributor; its SRs bring the load.
ALTER TABLE companies ADD COLUMN recharge_operator TEXT;

CREATE TABLE recharge_accounts (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  operator TEXT NOT NULL,                     -- gp, robi, airtel, banglalink, teletalk, other
  number TEXT NOT NULL,                       -- the shop's retailer number
  label TEXT,
  rate INTEGER NOT NULL DEFAULT 0,            -- commission, paisa earned per ৳1,000 of load
  low_alert INTEGER,                          -- warn when the balance falls below this (paisa)
  is_active INTEGER NOT NULL DEFAULT 1, note TEXT
);

CREATE TABLE recharge_transactions (          -- append-only; a mistake is cancelled by a reversal row
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  account_id TEXT NOT NULL,
  txn_type TEXT NOT NULL,                     -- recharge | buy | adjustment
  amount INTEGER NOT NULL,                    -- recharge: what the customer got; buy: load received
  balance_delta INTEGER NOT NULL DEFAULT 0,   -- + = more load in the account
  cash_delta INTEGER NOT NULL DEFAULT 0,      -- + = more cash in the SHOP drawer
  cost INTEGER NOT NULL DEFAULT 0,            -- buy: what the load costs the shop
  commission_est INTEGER NOT NULL DEFAULT 0,  -- recharge: estimated from the account's rate
  -- recharge: the part the customer has not paid; buy: the part still owed to the distributor
  due_amount INTEGER NOT NULL DEFAULT 0,
  customer_id TEXT, customer_phone TEXT,
  company_id TEXT, sr_id TEXT,
  void_of TEXT,
  txn_at TEXT NOT NULL, note TEXT
);
CREATE INDEX ix_recharge_txn_at ON recharge_transactions(txn_at);
CREATE INDEX ix_recharge_txn_account ON recharge_transactions(account_id, txn_at);
CREATE INDEX ix_recharge_txn_phone ON recharge_transactions(customer_phone, txn_at);
CREATE INDEX ix_recharge_txn_customer ON recharge_transactions(customer_id);
CREATE INDEX ix_recharge_txn_void ON recharge_transactions(void_of);

CREATE VIEW v_recharge_balance AS
  SELECT a.id AS account_id,
         COALESCE(SUM(CASE WHEN t.deleted = 0 THEN t.balance_delta END), 0) AS balance
  FROM recharge_accounts a LEFT JOIN recharge_transactions t ON t.account_id = a.id
  WHERE a.deleted = 0
  GROUP BY a.id;
