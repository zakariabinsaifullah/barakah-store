-- VIP customers: marked by the owner, shown under কাস্টমার → ভিআইপি.
ALTER TABLE customers ADD COLUMN is_vip INTEGER NOT NULL DEFAULT 0;
