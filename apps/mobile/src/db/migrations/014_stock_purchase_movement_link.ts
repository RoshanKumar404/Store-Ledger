import type { IMigration } from './migration.interface';
import type { ISqliteDriver } from '../drivers/driver.interface';
import type { UserRole } from '@kirana/shared';

export const migration014: IMigration = {
  version: 14,
  name: 'stock_purchase_movement_link',
  async up(driver: ISqliteDriver, role: UserRole = 'OWNER'): Promise<void> {
    if (role !== 'OWNER') return;

    const columns = await driver.getAllAsync<{ name: string }>('PRAGMA table_info(stock_purchase);');
    if (!columns.some((column) => column.name === 'stock_movement_id')) {
      await driver.execAsync('ALTER TABLE stock_purchase ADD COLUMN stock_movement_id TEXT;');
    }
    await driver.execAsync(
      'CREATE INDEX IF NOT EXISTS idx_stock_purchase_movement ON stock_purchase(stock_movement_id);',
    );
  },
};
