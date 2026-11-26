-- Local-only history of sync events (last 100 are kept), shown on the sync log screen.
CREATE TABLE sync_log (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  at      TEXT NOT NULL,
  kind    TEXT NOT NULL,   -- push | pull | error | info
  message TEXT NOT NULL
);
