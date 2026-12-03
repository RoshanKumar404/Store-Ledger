-- 006_v31_bills_customers_export.sql
-- Kirana Ledger v3.1: Device Registry, Bill & Customer Numbering, Shop Profile, User Directory

-- 1. Shop profile & device sequence columns
ALTER TABLE shop
  ADD COLUMN IF NOT EXISTS last_device_no INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS address VARCHAR(200),
  ADD COLUMN IF NOT EXISTS phone VARCHAR(20),
  ADD COLUMN IF NOT EXISTS gstin VARCHAR(15),
  ADD COLUMN IF NOT EXISTS bill_footer VARCHAR(120) DEFAULT 'Thank you, visit again!',
  ADD COLUMN IF NOT EXISTS bill_show_staff BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS bill_width VARCHAR(10) NOT NULL DEFAULT 'MM80';

-- 2. User display_name for served-by & user_directory
ALTER TABLE app_user
  ADD COLUMN IF NOT EXISTS display_name VARCHAR(120);

-- 3. Device registry (BE-36)
CREATE TABLE IF NOT EXISTS device (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id UUID NOT NULL REFERENCES shop(id) ON DELETE CASCADE,
  device_id VARCHAR(120) NOT NULL,
  device_code VARCHAR(10) NOT NULL,
  user_id UUID REFERENCES app_user(id) ON DELETE SET NULL,
  retired BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (shop_id, device_id),
  UNIQUE (shop_id, device_code)
);

CREATE INDEX IF NOT EXISTS ix_device_shop ON device(shop_id);

-- 4. Sale bill_no (BE-37)
ALTER TABLE sale
  ADD COLUMN IF NOT EXISTS bill_no VARCHAR(20);

CREATE UNIQUE INDEX IF NOT EXISTS uq_sale_shop_bill_no
  ON sale(shop_id, bill_no)
  WHERE bill_no IS NOT NULL;

-- 5. Customer customer_no & phone index (BE-39)
ALTER TABLE customer
  ADD COLUMN IF NOT EXISTS customer_no VARCHAR(20);

CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_shop_customer_no
  ON customer(shop_id, customer_no)
  WHERE customer_no IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_customer_shop_phone
  ON customer(shop_id, phone)
  WHERE phone IS NOT NULL;
