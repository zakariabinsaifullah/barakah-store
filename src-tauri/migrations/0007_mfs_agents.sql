-- Mobile banking step 2 (PLAN §17): the providers' distributors and their agents (DSR).

-- A company with a provider here is a mobile-banking distributor; its SRs are the agents.
ALTER TABLE companies ADD COLUMN mfs_provider TEXT;

-- Two more transaction types: cash paid to, or received from, an agent for float taken earlier.
-- SQLite cannot widen a CHECK in place, so the table is rebuilt with the same rows.
DROP VIEW v_mfs_wallet_balance;

CREATE TABLE mfs_transactions_new (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  account_id TEXT,
  txn_type TEXT NOT NULL CHECK (txn_type IN
    ('cash_in','cash_out','send_money','b2b_buy','b2b_return','agent_payment','agent_receipt',
     'commission','adjustment','transfer')),
  amount INTEGER NOT NULL,
  wallet_delta INTEGER NOT NULL DEFAULT 0,
  cash_delta INTEGER NOT NULL DEFAULT 0,
  charge INTEGER NOT NULL DEFAULT 0,
  fee INTEGER NOT NULL DEFAULT 0,
  commission_est INTEGER NOT NULL DEFAULT 0,
  -- Customer rows: the part the customer has not paid.
  -- Agent rows: the change in what the shop owes the distributor (+ = owes more).
  due_amount INTEGER NOT NULL DEFAULT 0,
  customer_id TEXT, customer_phone TEXT, trx_id TEXT,
  company_id TEXT, sr_id TEXT,
  void_of TEXT,
  txn_at TEXT NOT NULL, note TEXT
);
INSERT INTO mfs_transactions_new
  SELECT id, created_at, updated_at, hlc, device_id, deleted, account_id, txn_type, amount,
         wallet_delta, cash_delta, charge, fee, commission_est, due_amount, customer_id,
         customer_phone, trx_id, company_id, sr_id, void_of, txn_at, note
  FROM mfs_transactions;
DROP TABLE mfs_transactions;
ALTER TABLE mfs_transactions_new RENAME TO mfs_transactions;

CREATE INDEX ix_mfs_txn_at ON mfs_transactions(txn_at);
CREATE INDEX ix_mfs_txn_account ON mfs_transactions(account_id, txn_at);
CREATE INDEX ix_mfs_txn_customer ON mfs_transactions(customer_id);
CREATE INDEX ix_mfs_txn_company ON mfs_transactions(company_id, txn_at);
CREATE INDEX ix_mfs_txn_void ON mfs_transactions(void_of);

CREATE VIEW v_mfs_wallet_balance AS
  SELECT a.id AS account_id,
         COALESCE(SUM(CASE WHEN t.deleted = 0 THEN t.wallet_delta END), 0) AS balance
  FROM mfs_accounts a LEFT JOIN mfs_transactions t ON t.account_id = a.id
  WHERE a.deleted = 0
  GROUP BY a.id;
