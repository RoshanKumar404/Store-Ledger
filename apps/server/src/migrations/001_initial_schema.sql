-- Kirana Ledger: Initial PostgreSQL Database Migration (§BE-02)
-- Enables UUID generation extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Schema migration tracking table
CREATE TABLE IF NOT EXISTS schema_migrations (
  version integer PRIMARY KEY,
  name text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);

-- Tenant entity: Kirana Shop (§5)
CREATE TABLE IF NOT EXISTS shop (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  last_seq bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Users / Store owners & staff (§5)
CREATE TABLE IF NOT EXISTS app_user (
  id uuid PRIMARY KEY,
  shop_id uuid NOT NULL REFERENCES shop(id) ON DELETE CASCADE,
  email text NOT NULL CHECK (char_length(email) <= 254),
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'OWNER' CHECK (role IN ('OWNER', 'EMPLOYEE')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_user_email ON app_user (lower(email));

-- Rotating refresh tokens with SHA-256 storage (§5, §8.4)
CREATE TABLE IF NOT EXISTS refresh_token (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  family_id uuid NOT NULL,
  token_hash text NOT NULL,
  used_at timestamptz,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_rt_hash ON refresh_token (token_hash);
CREATE INDEX IF NOT EXISTS ix_rt_family ON refresh_token (family_id);

-- Tenant-isolated Product table with composite keys (§5)
CREATE TABLE IF NOT EXISTS product (
  id uuid PRIMARY KEY,
  shop_id uuid NOT NULL REFERENCES shop(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  unit text NOT NULL CHECK (char_length(unit) BETWEEN 1 AND 20),
  price_paise bigint NOT NULL CHECK (price_paise BETWEEN 0 AND 100000000),
  low_stock_milli bigint NOT NULL DEFAULT 0 CHECK (low_stock_milli >= 0),
  barcode text CHECK (char_length(barcode) <= 64),
  deleted_at timestamptz,
  field_meta jsonb NOT NULL DEFAULT '{}',
  UNIQUE (shop_id, id)
);
CREATE INDEX IF NOT EXISTS ix_product_shop ON product (shop_id);

-- Tenant-isolated Customer table with composite keys (§5)
CREATE TABLE IF NOT EXISTS customer (
  id uuid PRIMARY KEY,
  shop_id uuid NOT NULL REFERENCES shop(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  phone text CHECK (char_length(phone) <= 20),
  deleted_at timestamptz,
  field_meta jsonb NOT NULL DEFAULT '{}',
  UNIQUE (shop_id, id)
);
CREATE INDEX IF NOT EXISTS ix_customer_shop ON customer (shop_id);

-- Sales records with composite foreign keys (§5)
CREATE TABLE IF NOT EXISTS sale (
  id uuid PRIMARY KEY,
  shop_id uuid NOT NULL REFERENCES shop(id) ON DELETE CASCADE,
  customer_id uuid,
  created_by uuid NOT NULL,
  total_paise bigint NOT NULL CHECK (total_paise BETWEEN 0 AND 100000000),
  payment text NOT NULL CHECK (payment IN ('CASH', 'UPI', 'CREDIT')),
  sold_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, id),
  FOREIGN KEY (shop_id, customer_id) REFERENCES customer (shop_id, id),
  FOREIGN KEY (shop_id, created_by) REFERENCES app_user (shop_id, id)
);
CREATE INDEX IF NOT EXISTS ix_sale_shop_time ON sale (shop_id, sold_at);

-- Line items with composite foreign keys (§5)
CREATE TABLE IF NOT EXISTS sale_item (
  id uuid PRIMARY KEY,
  shop_id uuid NOT NULL,
  sale_id uuid NOT NULL,
  product_id uuid NOT NULL,
  qty_milli bigint NOT NULL CHECK (qty_milli > 0),
  unit_price_paise bigint NOT NULL CHECK (unit_price_paise >= 0),
  line_total_paise bigint NOT NULL CHECK (line_total_paise >= 0),
  FOREIGN KEY (shop_id, sale_id) REFERENCES sale (shop_id, id) ON DELETE CASCADE,
  FOREIGN KEY (shop_id, product_id) REFERENCES product (shop_id, id)
);
CREATE INDEX IF NOT EXISTS ix_sale_item_sale ON sale_item (sale_id);

-- Immutable stock movements (§5)
CREATE TABLE IF NOT EXISTS stock_movement (
  id uuid PRIMARY KEY,
  shop_id uuid NOT NULL REFERENCES shop(id) ON DELETE CASCADE,
  product_id uuid NOT NULL,
  created_by uuid NOT NULL,
  delta_milli bigint NOT NULL CHECK (delta_milli <> 0),
  reason text NOT NULL CHECK (reason IN ('SALE', 'PURCHASE', 'ADJUSTMENT', 'COUNT')),
  ref_id text,
  at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, id),
  FOREIGN KEY (shop_id, product_id) REFERENCES product (shop_id, id),
  FOREIGN KEY (shop_id, created_by) REFERENCES app_user (shop_id, id)
);
CREATE INDEX IF NOT EXISTS ix_sm_shop_product ON stock_movement (shop_id, product_id);

-- Immutable udhaar ledger (§5)
CREATE TABLE IF NOT EXISTS ledger_entry (
  id uuid PRIMARY KEY,
  shop_id uuid NOT NULL REFERENCES shop(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  created_by uuid NOT NULL,
  delta_paise bigint NOT NULL CHECK (delta_paise <> 0),
  reason text NOT NULL CHECK (reason IN ('CREDIT_SALE', 'PAYMENT', 'ADJUSTMENT')),
  ref_id text,
  at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, id),
  FOREIGN KEY (shop_id, customer_id) REFERENCES customer (shop_id, id),
  FOREIGN KEY (shop_id, created_by) REFERENCES app_user (shop_id, id)
);
CREATE INDEX IF NOT EXISTS ix_le_shop_customer ON ledger_entry (shop_id, customer_id);

-- Review records for stock movements (§5, §9)
CREATE TABLE IF NOT EXISTS movement_review (
  movement_id uuid PRIMARY KEY,
  shop_id uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED')),
  reviewed_by uuid NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  note text,
  FOREIGN KEY (shop_id, movement_id) REFERENCES stock_movement (shop_id, id) ON DELETE CASCADE,
  FOREIGN KEY (shop_id, reviewed_by) REFERENCES app_user (shop_id, id)
);

-- Monotonic change log sequence per shop (§5, §6.1)
CREATE TABLE IF NOT EXISTS change_log (
  shop_id uuid NOT NULL REFERENCES shop(id) ON DELETE CASCADE,
  seq bigint NOT NULL,
  entity text NOT NULL,
  entity_id uuid NOT NULL,
  op_id uuid NOT NULL,
  PRIMARY KEY (shop_id, seq)
);
CREATE INDEX IF NOT EXISTS ix_cl_op ON change_log (shop_id, op_id);

-- Processed operations for idempotency and replay protection (§5, §6.2)
CREATE TABLE IF NOT EXISTS processed_op (
  shop_id uuid NOT NULL REFERENCES shop(id) ON DELETE CASCADE,
  op_id uuid NOT NULL,
  payload_hash text NOT NULL,
  status text NOT NULL CHECK (status IN ('APPLIED', 'REJECTED', 'DUPLICATE')),
  result jsonb NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, op_id)
);
