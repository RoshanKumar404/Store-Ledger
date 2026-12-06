import type { IMigration } from './migration.interface';
import type { ISqliteDriver } from '../drivers/driver.interface';

/**
 * 008_ensure_sale_columns: Ensure sale.bill_no and customer.customer_no exist
 * across all roles (including STOREMAN with custom sell capability).
 */
export const migration008: IMigration = {
  version: 8,
  name: 'ensure_sale_bill_no_columns',
  async up(driver: ISqliteDriver): Promise<void> {
    await driver.execAsync(`ALTER TABLE sale ADD COLUMN bill_no TEXT;`).catch(() => {});
    await driver.execAsync(`CREATE INDEX IF NOT EXISTS ix_sale_bill_no ON sale(bill_no);`).catch(() => {});
    await driver.execAsync(`CREATE INDEX IF NOT EXISTS ix_sale_customer ON sale(customer_id, sold_at DESC);`).catch(() => {});
    await driver.execAsync(`ALTER TABLE customer ADD COLUMN customer_no TEXT;`).catch(() => {});
    await driver.execAsync(`CREATE INDEX IF NOT EXISTS ix_customer_no ON customer(customer_no);`).catch(() => {});
    await driver.execAsync(`CREATE INDEX IF NOT EXISTS ix_customer_phone ON customer(phone);`).catch(() => {});
  },
};
