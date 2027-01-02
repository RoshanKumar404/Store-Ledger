import type { IMigration } from './migration.interface';

export const migration011: IMigration = {
  version: 11,
  name: 'v33_analytics_and_attendance',
  up: async (driver) => {
    await driver.execAsync(`
      CREATE TABLE IF NOT EXISTS rollup_dirty (
        kind TEXT NOT NULL,
        day INTEGER NOT NULL,
        PRIMARY KEY (kind, day)
      );

      CREATE TABLE IF NOT EXISTS daily_sales_rollup (
        day INTEGER NOT NULL,
        payment TEXT NOT NULL,
        bills INTEGER NOT NULL,
        revenue_paise INTEGER NOT NULL,
        cost_paise INTEGER NOT NULL,
        cost_missing_bills INTEGER NOT NULL,
        unverified_paise INTEGER NOT NULL,
        PRIMARY KEY (day, payment)
      );

      CREATE TABLE IF NOT EXISTS daily_product_rollup (
        day INTEGER NOT NULL,
        product_id TEXT NOT NULL,
        base_qty_milli INTEGER NOT NULL,
        revenue_paise INTEGER NOT NULL,
        cost_paise INTEGER NOT NULL,
        PRIMARY KEY (day, product_id)
      );

      CREATE TABLE IF NOT EXISTS daily_customer_rollup (
        day INTEGER NOT NULL,
        customer_id TEXT NOT NULL,
        bills INTEGER NOT NULL,
        bought_paise INTEGER NOT NULL,
        credit_paise INTEGER NOT NULL,
        payments_paise INTEGER NOT NULL,
        PRIMARY KEY (day, customer_id)
      );

      CREATE TABLE IF NOT EXISTS daily_supplier_rollup (
        day INTEGER NOT NULL,
        supplier_id TEXT NOT NULL,
        purchased_paise INTEGER NOT NULL,
        paid_paise INTEGER NOT NULL,
        PRIMARY KEY (day, supplier_id)
      );

      CREATE INDEX IF NOT EXISTS ix_ledger_customer_at
        ON ledger_entry (customer_id, at);

      CREATE TABLE IF NOT EXISTS attendance_event (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        work_date TEXT NOT NULL,
        kind TEXT NOT NULL,
        status TEXT,
        at INTEGER NOT NULL,
        skew_seconds INTEGER,
        marked_by TEXT NOT NULL,
        note TEXT
      );

      CREATE INDEX IF NOT EXISTS ix_att_user_date
        ON attendance_event (user_id, work_date, at);
    `);
  },
};
