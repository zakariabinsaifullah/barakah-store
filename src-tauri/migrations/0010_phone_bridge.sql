-- Optional phone bridge (PLAN §19).

-- SMS texts handed over by the phone (or pasted by hand), waiting for a person to look at them.
-- Local to this computer: it is a to-do list, not shop data, so it is not synced.
CREATE TABLE bridge_inbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  received_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',          -- new | done | dismissed
  -- The same message arriving twice (phone retry, pasted again) is kept once.
  UNIQUE (sender, body)
);
CREATE INDEX ix_bridge_inbox_status ON bridge_inbox(status, received_at);

-- The code the shop dials to recharge from this account, with {number} and {amount} where they
-- go, e.g. *123*{number}*{amount}*{pin}#. Empty = the phone is not offered a code.
ALTER TABLE recharge_accounts ADD COLUMN dial_template TEXT;
