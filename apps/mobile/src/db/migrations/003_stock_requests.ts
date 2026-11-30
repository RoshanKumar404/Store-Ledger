import type { IMigration } from './migration.interface';
import type { ISqliteDriver } from '../drivers/driver.interface';

export const migration003: IMigration = {
  version: 3,
  name: 'stock_requests',
  async up(driver: ISqliteDriver): Promise<void> {
    await driver.execAsync(`
      CREATE TABLE IF NOT EXISTS stock_request (
        id TEXT PRIMARY KEY,
        product_id TEXT NOT NULL,
        product_name TEXT,
        product_unit TEXT,
        requested_by TEXT NOT NULL,
        requested_by_name TEXT,
        delta_milli INTEGER NOT NULL CHECK (delta_milli <> 0),
        reason TEXT NOT NULL,
        note TEXT,
        status TEXT NOT NULL DEFAULT 'PENDING',
        reviewed_by TEXT,
        reviewed_at INTEGER,
        review_note TEXT,
        requested_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS ix_sr_status ON stock_request(status, requested_at DESC);
    `);
  },
};
