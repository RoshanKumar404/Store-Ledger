import type { IMigration } from './migration.interface';
import type { ISqliteDriver } from '../drivers/driver.interface';
import type { UserRole } from '@kirana/shared';

export const migration013: IMigration = {
  version: 13,
  name: 'supplier_payment_purchase_link',
  async up(driver: ISqliteDriver, role: UserRole = 'OWNER'): Promise<void> {
    if (role !== 'OWNER') return;

    const columns = await driver.getAllAsync<{ name: string }>('PRAGMA table_info(supplier_payment);');
    if (!columns.some((column) => column.name === 'purchase_id')) {
      await driver.execAsync('ALTER TABLE supplier_payment ADD COLUMN purchase_id TEXT;');
    }
  },
};
