import type { IMigration } from './migration.interface';
import type { ISqliteDriver } from '../drivers/driver.interface';

export const migration006: IMigration = {
  version: 6,
  name: 'expense_review',
  async up(driver: ISqliteDriver): Promise<void> {
    await driver.execAsync(`
      CREATE TABLE IF NOT EXISTS expense_review (
        expense_id TEXT PRIMARY KEY,
        decision TEXT NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED')),
        reviewed_by TEXT NOT NULL,
        reviewed_at INTEGER NOT NULL,
        note TEXT
      );
    `);
  },
};
