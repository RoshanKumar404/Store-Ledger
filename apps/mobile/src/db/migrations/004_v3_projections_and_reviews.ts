import type { IMigration } from './migration.interface';
import type { ISqliteDriver } from '../drivers/driver.interface';
import type { UserRole } from '@kirana/shared';

/**
 * 004_v3_projections_and_reviews: V3 Role Projections, Reviews & Isolated Tables (§FE-27, §BE-31)
 *
 * Implements offline role profile isolation:
 * - Projections: stock_level and customer_balance for staff devices
 * - Reviews: sale_review for salesman & owner
 * - Owner-only tables: sale_flag, product_cost, sale_item_cost, supplier, purchase, purchase_item, supplier_payment
 * - Staff cash_close NEVER stores expected_paise or diff_paise columns
 */
export const migration004: IMigration = {
  version: 4,
  name: 'v3_projections_and_reviews',
  async up(driver: ISqliteDriver, role: UserRole = 'OWNER'): Promise<void> {
    // 1. Projections & reviews available to all roles with appropriate allowlist
    await driver.execAsync(`
      CREATE TABLE IF NOT EXISTS stock_level (
        product_id TEXT PRIMARY KEY,
        stock_milli INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS customer_balance (
        customer_id TEXT PRIMARY KEY,
        owed_paise INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sale_review (
        sale_id TEXT PRIMARY KEY,
        decision TEXT NOT NULL,
        reviewed_by TEXT NOT NULL,
        reviewed_at INTEGER NOT NULL,
        note TEXT
      );
    `);

    // 2. Role-specific tables (§8.2)
    if (role === 'OWNER') {
      await driver.execAsync(`
        CREATE TABLE IF NOT EXISTS sale_flag (
          id TEXT PRIMARY KEY,
          sale_id TEXT NOT NULL,
          flag TEXT NOT NULL,
          note TEXT,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS ix_sf_sale ON sale_flag(sale_id);

        CREATE TABLE IF NOT EXISTS product_cost (
          product_id TEXT PRIMARY KEY,
          avg_cost_paise INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sale_item_cost (
          id TEXT PRIMARY KEY,
          sale_item_id TEXT NOT NULL,
          unit_cost_paise INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS supplier (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          phone TEXT,
          address TEXT,
          balance_paise INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          deleted_at INTEGER
        );

        CREATE TABLE IF NOT EXISTS purchase (
          id TEXT PRIMARY KEY,
          supplier_id TEXT NOT NULL,
          total_paise INTEGER NOT NULL,
          invoice_no TEXT,
          purchased_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS purchase_item (
          id TEXT PRIMARY KEY,
          purchase_id TEXT NOT NULL,
          product_id TEXT NOT NULL,
          qty_milli INTEGER NOT NULL,
          unit_cost_paise INTEGER NOT NULL,
          line_total_paise INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS supplier_payment (
          id TEXT PRIMARY KEY,
          supplier_id TEXT NOT NULL,
          amount_paise INTEGER NOT NULL,
          payment_mode TEXT NOT NULL,
          paid_at INTEGER NOT NULL,
          note TEXT
        );

        CREATE TABLE IF NOT EXISTS cash_close (
          id TEXT PRIMARY KEY,
          closed_date TEXT NOT NULL,
          created_by TEXT NOT NULL,
          counted_paise INTEGER NOT NULL,
          expected_paise INTEGER,
          diff_paise INTEGER,
          closed_at INTEGER NOT NULL
        );
      `);
    } else {
      // Staff cash_close table: NEVER has expected_paise or diff_paise columns!
      await driver.execAsync(`
        CREATE TABLE IF NOT EXISTS cash_close (
          id TEXT PRIMARY KEY,
          closed_date TEXT NOT NULL,
          created_by TEXT NOT NULL,
          counted_paise INTEGER NOT NULL,
          closed_at INTEGER NOT NULL
        );
      `);
    }
  },
};
