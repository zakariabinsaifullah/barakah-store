-- Sound keys for searching in either script: typing "নাপা" finds "Napa", typing "hasan"
-- finds "হাসান". Derived from the rows' own text on each computer, so it is local only
-- (not a synced table) and can be rebuilt at any time.
CREATE TABLE search_keys (
  row_id TEXT PRIMARY KEY,
  tbl    TEXT NOT NULL,
  -- The text the key was made from; when the row's text changes the key is rebuilt.
  src    TEXT NOT NULL,
  -- ' ' + one sound key per word, e.g. ' hsn srkr'.
  phon   TEXT NOT NULL
);
