-- 010_product_unit_constraints.sql
-- Enforce unique active pack unit name per product (case-insensitive)

CREATE UNIQUE INDEX IF NOT EXISTS ux_product_unit_active_name
  ON product_unit (shop_id, product_id, lower(name))
  WHERE archived_at IS NULL;
