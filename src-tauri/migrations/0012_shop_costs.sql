-- "দোকানের খরচ": the shop's running bills (rent, electricity, internet: one row per month paid)
-- and its one-time set-up costs (security deposit, decoration, wiring).
--   monthly: counts as an expense. When it was paid from the shop's cash drawer, the same
--            payment is also a row in cash_entries (cash_entry_id) so the cash book matches.
--   fixed:   money put into the shop once. A record only: not in the cash book, not in profit.
CREATE TABLE shop_costs (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  hlc TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  cost_type TEXT NOT NULL CHECK (cost_type IN ('monthly','fixed')),
  name TEXT NOT NULL,                 -- "দোকান ভাড়া", "জামানত"
  amount INTEGER NOT NULL,            -- paisa
  month TEXT,                         -- 'YYYY-MM' the bill is for (monthly only)
  paid_on TEXT NOT NULL,              -- 'YYYY-MM-DD'
  cash_entry_id TEXT,                 -- the cash_entries row, when paid from the shop drawer
  note TEXT
);
CREATE INDEX ix_shop_costs_month ON shop_costs(cost_type, month);
CREATE INDEX ix_shop_costs_paid ON shop_costs(paid_on);
