-- Kirana Ledger: v3 User Roles, Permissions & Staff Invites (§BE-21)

-- 1. Drop old role check and backfill any legacy EMPLOYEE rows to SALESMAN
ALTER TABLE app_user DROP CONSTRAINT IF EXISTS app_user_role_check;
UPDATE app_user SET role = 'SALESMAN' WHERE role = 'EMPLOYEE';

ALTER TABLE app_user
  ADD CONSTRAINT app_user_role_check CHECK (role IN ('OWNER', 'SALESMAN', 'STOREMAN'));

-- 2. Add username, permissions, active columns, version and make email nullable
ALTER TABLE app_user
  ADD COLUMN IF NOT EXISTS username text,
  ADD COLUMN IF NOT EXISTS permissions jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;

-- Backfill usernames for any non-owner staff rows that do not have a username yet
UPDATE app_user
SET username = 'staff_' || substring(replace(id::text, '-', '') from 1 for 6)
WHERE role <> 'OWNER' AND username IS NULL;

-- Backfill default permissions for salesman rows
UPDATE app_user
SET permissions = '{"sell": true, "sell_credit": false, "credit_limit_paise": 0, "discount_max_pct": 0, "stock_view": true, "stock_propose": true, "stock_direct": false, "price_view": true, "customer_add": true, "expense_add": true}'::jsonb
WHERE role = 'SALESMAN' AND (permissions IS NULL OR permissions = '{}'::jsonb);

ALTER TABLE app_user ALTER COLUMN email DROP NOT NULL;

-- 3. Username format and identity checks
ALTER TABLE app_user DROP CONSTRAINT IF EXISTS app_user_username_check;
ALTER TABLE app_user
  ADD CONSTRAINT app_user_username_check CHECK (username IS NULL OR username ~ '^[a-z0-9_]{3,32}$');

ALTER TABLE app_user DROP CONSTRAINT IF EXISTS app_user_identity;
ALTER TABLE app_user
  ADD CONSTRAINT app_user_identity CHECK (
    (role = 'OWNER' AND email IS NOT NULL) OR (role <> 'OWNER' AND username IS NOT NULL)
  );

CREATE UNIQUE INDEX IF NOT EXISTS ux_user_username ON app_user (lower(username)) WHERE username IS NOT NULL;

-- 4. Device ID on refresh tokens
ALTER TABLE refresh_token
  ADD COLUMN IF NOT EXISTS device_id text;

-- 5. Sale item composite uniqueness for foreign key references
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sale_item_shop_id_uq') THEN
    ALTER TABLE sale_item ADD CONSTRAINT sale_item_shop_id_uq UNIQUE (shop_id, id);
  END IF;
END $$;

-- 6. Staff invites table (§4)
CREATE TABLE IF NOT EXISTS staff_invite (
  id uuid PRIMARY KEY,
  shop_id uuid NOT NULL REFERENCES shop(id) ON DELETE CASCADE,
  code_hash text NOT NULL UNIQUE,
  role text NOT NULL CHECK (role IN ('SALESMAN', 'STOREMAN')),
  permissions jsonb NOT NULL DEFAULT '{}',
  created_by uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  used_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, id),
  FOREIGN KEY (shop_id, created_by) REFERENCES app_user (shop_id, id),
  FOREIGN KEY (shop_id, used_by) REFERENCES app_user (shop_id, id)
);

CREATE INDEX IF NOT EXISTS ix_staff_invite_hash ON staff_invite (code_hash);
CREATE INDEX IF NOT EXISTS ix_staff_invite_shop ON staff_invite (shop_id, expires_at);
