-- 009_v32_multi_unit.sql
-- Multi-unit product conversions & movement/sale snapshots

CREATE TABLE IF NOT EXISTS product_unit (
  id uuid PRIMARY KEY,
  shop_id uuid NOT NULL REFERENCES shop(id) ON DELETE CASCADE,
  product_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 32),
  factor_milli integer NOT NULL CHECK (factor_milli > 0),
  price_paise integer NOT NULL CHECK (price_paise >= 0),
  barcode text CHECK (char_length(barcode) <= 64),
  archived_at timestamptz,
  UNIQUE (shop_id, id),
  FOREIGN KEY (shop_id, product_id) REFERENCES product (shop_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS ix_product_unit_product
  ON product_unit (shop_id, product_id)
  WHERE archived_at IS NULL;

ALTER TABLE sale_item
  ADD COLUMN IF NOT EXISTS unit_id uuid,
  ADD COLUMN IF NOT EXISTS unit_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS unit_factor_milli integer NOT NULL DEFAULT 1000,
  ADD COLUMN IF NOT EXISTS base_qty_milli integer;

UPDATE sale_item SET base_qty_milli = qty_milli WHERE base_qty_milli IS NULL;

ALTER TABLE stock_movement
  ADD COLUMN IF NOT EXISTS entry_unit_id uuid,
  ADD COLUMN IF NOT EXISTS entry_unit_name text,
  ADD COLUMN IF NOT EXISTS entry_factor_milli integer,
  ADD COLUMN IF NOT EXISTS entry_qty_milli integer;

ALTER TABLE stock_request
  ADD COLUMN IF NOT EXISTS entry_unit_id uuid,
  ADD COLUMN IF NOT EXISTS entry_unit_name text,
  ADD COLUMN IF NOT EXISTS entry_factor_milli integer,
  ADD COLUMN IF NOT EXISTS entry_qty_milli integer;
