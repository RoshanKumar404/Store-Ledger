import type { IMigration } from './migration.interface';
import type { ISqliteDriver } from '../drivers/driver.interface';

/**
 * 009_product_packs: Store optional alternate/pack unit conversions per product
 * (e.g. 1 bag = 50 kg, 1 box = 20 pkt) without altering synced product schema.
 */
export const migration009: IMigration = {
  version: 9,
  name: 'product_packs',
  async up(driver: ISqliteDriver): Promise<void> {
    await driver.execAsync(`
      CREATE TABLE IF NOT EXISTS product_pack (
        product_id TEXT PRIMARY KEY,
        pack_unit TEXT NOT NULL,
        pack_qty_milli INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  },
};
