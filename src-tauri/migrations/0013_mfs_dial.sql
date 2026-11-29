-- The menu code of a mobile-banking wallet (bKash *247#, Nagad *167#, …), so that after a cash
-- in or send money is saved the paired phone can open its dialler on that menu, with the
-- customer's number shown on the phone. Empty = use the provider's usual code when known.
ALTER TABLE mfs_accounts ADD COLUMN dial_template TEXT;
