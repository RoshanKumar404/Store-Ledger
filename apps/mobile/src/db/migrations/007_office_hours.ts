import type { IMigration } from './migration.interface';
import type { ISqliteDriver } from '../drivers/driver.interface';

export const migration007: IMigration = {
  version: 7,
  name: 'office_hours',
  async up(driver: ISqliteDriver): Promise<void> {
    await driver
      .execAsync(`ALTER TABLE shop_profile ADD COLUMN office_start_time TEXT;`)
      .catch(() => {});
    await driver
      .execAsync(`ALTER TABLE shop_profile ADD COLUMN office_end_time TEXT;`)
      .catch(() => {});
  },
};
