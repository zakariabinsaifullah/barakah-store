-- Indexes for lookups that had none and got slower as the shop's history grew
-- (the "slow products" report took many seconds on a year of sales).
CREATE INDEX IF NOT EXISTS ix_sale_items_product     ON sale_items(product_id);
CREATE INDEX IF NOT EXISTS ix_purchase_items_purchase ON purchase_items(purchase_id);
CREATE INDEX IF NOT EXISTS ix_purchase_items_product  ON purchase_items(product_id);
CREATE INDEX IF NOT EXISTS ix_purchases_date         ON purchases(purchased_at);
CREATE INDEX IF NOT EXISTS ix_purchases_company      ON purchases(company_id);
CREATE INDEX IF NOT EXISTS ix_sl_company             ON supplier_ledger(company_id, entry_at);
CREATE INDEX IF NOT EXISTS ix_cash_entries_at        ON cash_entries(entry_at);
CREATE INDEX IF NOT EXISTS ix_promises_customer      ON due_promises(customer_id);
CREATE INDEX IF NOT EXISTS ix_srs_company            ON srs(company_id);
-- Finding a transaction that was already recorded, by its TrxID.
CREATE INDEX IF NOT EXISTS ix_mfs_txn_trx            ON mfs_transactions(trx_id);
