import type { IMigration } from './migration.interface';
import type { ISqliteDriver } from '../drivers/driver.interface';
import type { UserRole } from '@kirana/shared';

export const migration012: IMigration = {
  version: 12,
  name: 'purchase_bill_attachment',
  async up(driver: ISqliteDriver, role: UserRole = 'OWNER'): Promise<void> {
    if (role === 'OWNER') {
      await driver.execAsync(`ALTER TABLE purchase ADD COLUMN bill_image_uri TEXT;`).catch(() => {});
    }
  },
};
