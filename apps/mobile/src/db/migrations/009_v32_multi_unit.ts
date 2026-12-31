import type { IMigration } from './migration.interface';
import type { ISqliteDriver } from '../drivers/driver.interface';

/**
 * 009_v32_multi_unit: Multi-unit product conversions and snapshot columns
 * on sale_item, stock_movement, and stock_request.
 */
export const migration009: IMigration = {
  version: 9,
  name: 'v32_multi_unit',
  async up(driver: ISqliteDriver): Promise<void> {
    await driver.execAsync(`
      CREATE TABLE IF NOT EXISTS product_unit (
        id TEXT PRIMARY KEY,
        product_id TEXT NOT NULL,
        name TEXT NOT NULL,
        factor_milli INTEGER NOT NULL,
        price_paise INTEGER NOT NULL,
        barcode TEXT,
        archived_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS ix_product_unit_product
        ON product_unit (product_id) WHERE archived_at IS NULL;
    `);

    await driver.execAsync(`ALTER TABLE sale_item ADD COLUMN unit_id TEXT;`).catch(() => {});
    await driver.execAsync(`ALTER TABLE sale_item ADD COLUMN unit_name TEXT NOT NULL DEFAULT '';`).catch(() => {});
    await driver.execAsync(`ALTER TABLE sale_item ADD COLUMN unit_factor_milli INTEGER NOT NULL DEFAULT 1000;`).catch(() => {});
    await driver.execAsync(`ALTER TABLE sale_item ADD COLUMN base_qty_milli INTEGER;`).catch(() => {});
    await driver.execAsync(`UPDATE sale_item SET base_qty_milli = qty_milli WHERE base_qty_milli IS NULL;`).catch(() => {});

    await driver.execAsync(`ALTER TABLE stock_movement ADD COLUMN entry_unit_id TEXT;`).catch(() => {});
    await driver.execAsync(`ALTER TABLE stock_movement ADD COLUMN entry_unit_name TEXT;`).catch(() => {});
    await driver.execAsync(`ALTER TABLE stock_movement ADD COLUMN entry_factor_milli INTEGER;`).catch(() => {});
    await driver.execAsync(`ALTER TABLE stock_movement ADD COLUMN entry_qty_milli INTEGER;`).catch(() => {});

    await driver.execAsync(`ALTER TABLE stock_request ADD COLUMN entry_unit_id TEXT;`).catch(() => {});
    await driver.execAsync(`ALTER TABLE stock_request ADD COLUMN entry_unit_name TEXT;`).catch(() => {});
    await driver.execAsync(`ALTER TABLE stock_request ADD COLUMN entry_factor_milli INTEGER;`).catch(() => {});
    await driver.execAsync(`ALTER TABLE stock_request ADD COLUMN entry_qty_milli INTEGER;`).catch(() => {});
  },
};
