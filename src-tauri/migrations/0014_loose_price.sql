-- A product sold both by the pack and by the piece can have its own price for one piece
-- (a packet of 12 for ৳100, but ৳10 for a single one). NULL = the pack price divided by the
-- number of pieces, as before.
ALTER TABLE products ADD COLUMN loose_price INTEGER;   -- paisa per base unit
