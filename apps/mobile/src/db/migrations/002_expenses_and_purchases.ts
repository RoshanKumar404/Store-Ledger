import type { IMigration } from './migration.interface';
import type { ISqliteDriver } from '../drivers/driver.interface';
import type { UserRole } from '@kirana/shared';

/**
 * 002_expenses_and_purchases: Store expenses and supplier stock payments
 *
 * Implements offline-first tracking for:
 * 1. Store operating expenses (godown rent, staff salary, electricity, tea, etc.)
 * 2. Supplier stock payments (item/supplier name, quantity, amount, receipt image) - OWNER ONLY
 */
export const migration002: IMigration = {
  version: 2,
  name: 'expenses_and_stock_purchases',
  async up(driver: ISqliteDriver, role: UserRole = 'OWNER'): Promise<void> {
    await driver.execAsync(`
      CREATE TABLE IF NOT EXISTS expense (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
        payment_mode TEXT NOT NULL DEFAULT 'CASH',
        note TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_expense_created_at ON expense(created_at);
      CREATE INDEX IF NOT EXISTS idx_expense_category ON expense(category);
    `);

    // Stock purchase is an owner-only entity containing purchase amounts
    if (role === 'OWNER') {
      await driver.execAsync(`
        CREATE TABLE IF NOT EXISTS stock_purchase (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          quantity TEXT NOT NULL,
          amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
          image_uri TEXT,
          note TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          deleted_at INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_stock_purchase_created_at ON stock_purchase(created_at);
      `);
    }
  },
};
