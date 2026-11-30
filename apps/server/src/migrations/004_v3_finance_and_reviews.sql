-- Kirana Ledger: v3 Finance, Reviews & Projection Tables (§BE-22)

-- 1. Product cost (moving average cost, owner-only)
CREATE TABLE IF NOT EXISTS product_cost (
  shop_id uuid NOT NULL,
  product_id uuid NOT NULL,
  avg_cost_paise bigint NOT NULL CHECK (avg_cost_paise BETWEEN 0 AND 100000000),
  last_cost_paise bigint CHECK (last_cost_paise BETWEEN 0 AND 100000000),
  PRIMARY KEY (shop_id, product_id),
  FOREIGN KEY (shop_id, product_id) REFERENCES product (shop_id, id) ON DELETE CASCADE
);

-- 2. Sale item cost (captured average cost at sale time, owner-only)
CREATE TABLE IF NOT EXISTS sale_item_cost (
  shop_id uuid NOT NULL,
  sale_item_id uuid NOT NULL,
  unit_cost_paise bigint NOT NULL CHECK (unit_cost_paise BETWEEN 0 AND 100000000),
  PRIMARY KEY (shop_id, sale_item_id),
  FOREIGN KEY (shop_id, sale_item_id) REFERENCES sale_item (shop_id, id) ON DELETE CASCADE
);

-- 3. Sale flags (anomalies detected at sale creation, owner-only)
CREATE TABLE IF NOT EXISTS sale_flag (
  shop_id uuid NOT NULL,
  sale_id uuid NOT NULL,
  code text NOT NULL CHECK (code IN ('PRICE_DIFF', 'CREDIT_LIMIT', 'FUTURE_TIME', 'NEGATIVE_STOCK')),
  detail text CHECK (char_length(detail) <= 200),
  PRIMARY KEY (shop_id, sale_id, code),
  FOREIGN KEY (shop_id, sale_id) REFERENCES sale (shop_id, id) ON DELETE CASCADE
);

-- 4. Audit log (append-only security log)
CREATE TABLE IF NOT EXISTS audit_log (
  id bigserial PRIMARY KEY,
  shop_id uuid NOT NULL REFERENCES shop(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL,
  action text NOT NULL,
  entity text,
  entity_id uuid,
  meta jsonb NOT NULL DEFAULT '{}',
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_audit_shop_time ON audit_log (shop_id, at DESC);

-- 5. Sale review (verification or voiding of sales)
CREATE TABLE IF NOT EXISTS sale_review (
  id uuid PRIMARY KEY,
  shop_id uuid NOT NULL,
  sale_id uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('VERIFIED', 'VOIDED')),
  reviewed_by uuid NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  note text CHECK (char_length(note) <= 200),
  UNIQUE (shop_id, id),
  FOREIGN KEY (shop_id, sale_id) REFERENCES sale (shop_id, id) ON DELETE CASCADE,
  FOREIGN KEY (shop_id, reviewed_by) REFERENCES app_user (shop_id, id)
);
CREATE INDEX IF NOT EXISTS ix_sale_review ON sale_review (shop_id, sale_id, reviewed_at DESC);

-- 6. Supplier entity
CREATE TABLE IF NOT EXISTS supplier (
  id uuid PRIMARY KEY,
  shop_id uuid NOT NULL REFERENCES shop(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  phone text CHECK (char_length(phone) <= 20),
  deleted_at timestamptz,
  field_meta jsonb NOT NULL DEFAULT '{}',
  UNIQUE (shop_id, id)
);
CREATE INDEX IF NOT EXISTS ix_supplier_shop ON supplier (shop_id);

-- 7. Purchase records
CREATE TABLE IF NOT EXISTS purchase (
  id uuid PRIMARY KEY,
  shop_id uuid NOT NULL,
  supplier_id uuid,
  created_by uuid NOT NULL,
  total_paise bigint NOT NULL CHECK (total_paise BETWEEN 0 AND 1000000000),
  bought_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, id),
  FOREIGN KEY (shop_id) REFERENCES shop(id) ON DELETE CASCADE,
  FOREIGN KEY (shop_id, supplier_id) REFERENCES supplier (shop_id, id),
  FOREIGN KEY (shop_id, created_by) REFERENCES app_user (shop_id, id)
);
CREATE INDEX IF NOT EXISTS ix_purchase_shop ON purchase (shop_id, bought_at DESC);

-- 8. Purchase item lines
CREATE TABLE IF NOT EXISTS purchase_item (
  id uuid PRIMARY KEY,
  shop_id uuid NOT NULL,
  purchase_id uuid NOT NULL,
  product_id uuid NOT NULL,
  qty_milli bigint NOT NULL CHECK (qty_milli > 0),
  unit_cost_paise bigint NOT NULL CHECK (unit_cost_paise BETWEEN 0 AND 100000000),
  UNIQUE (shop_id, id),
  FOREIGN KEY (shop_id, purchase_id) REFERENCES purchase (shop_id, id) ON DELETE CASCADE,
  FOREIGN KEY (shop_id, product_id) REFERENCES product (shop_id, id)
);

-- 9. Supplier payments
CREATE TABLE IF NOT EXISTS supplier_payment (
  id uuid PRIMARY KEY,
  shop_id uuid NOT NULL,
  supplier_id uuid NOT NULL,
  purchase_id uuid,
  amount_paise bigint NOT NULL CHECK (amount_paise BETWEEN 1 AND 1000000000),
  method text NOT NULL CHECK (method IN ('CASH', 'UPI', 'BANK')),
  paid_at timestamptz NOT NULL,
  created_by uuid NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, id),
  FOREIGN KEY (shop_id) REFERENCES shop(id) ON DELETE CASCADE,
  FOREIGN KEY (shop_id, supplier_id) REFERENCES supplier (shop_id, id),
  FOREIGN KEY (shop_id, purchase_id) REFERENCES purchase (shop_id, id),
  FOREIGN KEY (shop_id, created_by) REFERENCES app_user (shop_id, id)
);
CREATE INDEX IF NOT EXISTS ix_supplier_payment_shop ON supplier_payment (shop_id, paid_at DESC);

-- 10. Expenses
CREATE TABLE IF NOT EXISTS expense (
  id uuid PRIMARY KEY,
  shop_id uuid NOT NULL,
  created_by uuid NOT NULL,
  category text NOT NULL CHECK (category IN ('RENT', 'POWER', 'TRANSPORT', 'SALARY', 'REPAIR', 'TEA_SNACKS', 'OTHER')),
  amount_paise bigint NOT NULL CHECK (amount_paise BETWEEN 1 AND 100000000),
  paid_from text NOT NULL CHECK (paid_from IN ('TILL', 'OWNER')),
  note text CHECK (char_length(note) <= 200),
  spent_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, id),
  FOREIGN KEY (shop_id) REFERENCES shop(id) ON DELETE CASCADE,
  FOREIGN KEY (shop_id, created_by) REFERENCES app_user (shop_id, id)
);
CREATE INDEX IF NOT EXISTS ix_expense_shop ON expense (shop_id, spent_at DESC);

-- 11. Expense reviews
CREATE TABLE IF NOT EXISTS expense_review (
  expense_id uuid PRIMARY KEY,
  shop_id uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED')),
  reviewed_by uuid NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  note text CHECK (char_length(note) <= 200),
  FOREIGN KEY (shop_id, expense_id) REFERENCES expense (shop_id, id) ON DELETE CASCADE,
  FOREIGN KEY (shop_id, reviewed_by) REFERENCES app_user (shop_id, id)
);
CREATE INDEX IF NOT EXISTS ix_expense_review ON expense_review (shop_id, reviewed_at DESC);

-- 12. Cash close
CREATE TABLE IF NOT EXISTS cash_close (
  id uuid PRIMARY KEY,
  shop_id uuid NOT NULL,
  user_id uuid NOT NULL,
  business_date date NOT NULL,
  counted_paise bigint NOT NULL CHECK (counted_paise >= 0),
  expected_paise bigint,
  diff_paise bigint,
  note text CHECK (char_length(note) <= 200),
  closed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, user_id, business_date),
  FOREIGN KEY (shop_id) REFERENCES shop(id) ON DELETE CASCADE,
  FOREIGN KEY (shop_id, user_id) REFERENCES app_user (shop_id, id)
);
CREATE INDEX IF NOT EXISTS ix_cash_close_shop_date ON cash_close (shop_id, business_date DESC);

-- 13. Projection tables for staff phones (server-maintained)
CREATE TABLE IF NOT EXISTS stock_level (
  shop_id uuid NOT NULL,
  product_id uuid NOT NULL,
  stock_milli bigint NOT NULL,
  PRIMARY KEY (shop_id, product_id),
  FOREIGN KEY (shop_id, product_id) REFERENCES product (shop_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS customer_balance (
  shop_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  owed_paise bigint NOT NULL,
  PRIMARY KEY (shop_id, customer_id),
  FOREIGN KEY (shop_id, customer_id) REFERENCES customer (shop_id, id) ON DELETE CASCADE
);
