-- Short fingerprint of a stored product picture. Lists and menus send the picture's own
-- address with this fingerprint instead of the picture itself (up to 2 MB each), so screens
-- download each picture once and keep it; the fingerprint changes when the picture does.
-- Filled in at server start (utils/productImage.js: repairProductImages).
ALTER TABLE products ADD COLUMN IF NOT EXISTS image_version TEXT;
