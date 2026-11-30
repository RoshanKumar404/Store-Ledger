-- Kirana Ledger: Wholesaler Staff Join Codes & Stock Update Requests (§BE-08+)

-- 1. Add owner join_code to shop for employee onboarding
ALTER TABLE shop
  ADD COLUMN IF NOT EXISTS join_code text;

-- Backfill any existing shops that do not have a join_code yet
UPDATE shop
SET join_code = upper(substring(replace(id::text, '-', '') from 1 for 6))
WHERE join_code IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_shop_join_code ON shop (upper(join_code));

-- 2. Add display name for staff/owner users
ALTER TABLE app_user
  ADD COLUMN IF NOT EXISTS name text;

-- 3. Stock update requests submitted by employees for owner approval
CREATE TABLE IF NOT EXISTS stock_request (
  id uuid PRIMARY KEY,
  shop_id uuid NOT NULL REFERENCES shop(id) ON DELETE CASCADE,
  product_id uuid NOT NULL,
  requested_by uuid NOT NULL,
  delta_milli bigint NOT NULL CHECK (delta_milli <> 0),
  reason text NOT NULL CHECK (reason IN ('PURCHASE', 'DAMAGE', 'RETURN', 'ADJUSTMENT', 'COUNT')),
  note text CHECK (char_length(note) <= 240),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text CHECK (char_length(review_note) <= 240),
  requested_at timestamptz NOT NULL DEFAULT now(),
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, id),
  FOREIGN KEY (shop_id, product_id) REFERENCES product (shop_id, id),
  FOREIGN KEY (shop_id, requested_by) REFERENCES app_user (shop_id, id),
  FOREIGN KEY (shop_id, reviewed_by) REFERENCES app_user (shop_id, id)
);

CREATE INDEX IF NOT EXISTS ix_sr_shop_status ON stock_request (shop_id, status, requested_at DESC);
