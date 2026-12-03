import type { IMigration } from './migration.interface';
import type { ISqliteDriver } from '../drivers/driver.interface';
import type { UserRole } from '@kirana/shared';

/**
 * 005_v31_bills_customers_shop: v3.1 Bills, Customer Code, Shop Profile & User Directory (§FE-40)
 */
export const migration005: IMigration = {
  version: 5,
  name: 'v31_bills_customers_shop',
  async up(driver: ISqliteDriver, role: UserRole = 'OWNER'): Promise<void> {
    // 1. Add bill_no to sale (for roles that have sale table: OWNER & SALESMAN)
    if (role !== 'STOREMAN') {
      await driver.execAsync(`
        ALTER TABLE sale ADD COLUMN bill_no TEXT;
      `).catch(() => {});
      await driver.execAsync(`
        CREATE INDEX IF NOT EXISTS ix_sale_bill_no ON sale(bill_no);
        CREATE INDEX IF NOT EXISTS ix_sale_customer ON sale(customer_id, sold_at DESC);
      `);
    }

    // 2. Add customer_no to customer (for roles that have customer table: OWNER & SALESMAN)
    if (role !== 'STOREMAN') {
      await driver.execAsync(`
        ALTER TABLE customer ADD COLUMN customer_no TEXT;
      `).catch(() => {});
      await driver.execAsync(`
        CREATE INDEX IF NOT EXISTS ix_customer_no ON customer(customer_no);
        CREATE INDEX IF NOT EXISTS ix_customer_phone ON customer(phone);
      `);
    }

    // 3. Shop profile & user directory (all roles)
    await driver.execAsync(`
      CREATE TABLE IF NOT EXISTS shop_profile (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        address TEXT,
        phone TEXT,
        gstin TEXT,
        bill_footer TEXT,
        bill_show_staff INTEGER NOT NULL DEFAULT 0,
        bill_width TEXT NOT NULL DEFAULT 'MM80'
      );

      CREATE TABLE IF NOT EXISTS user_directory (
        id TEXT PRIMARY KEY,
        name TEXT,
        display_name TEXT,
        role TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1
      );
    `);
  },
};
