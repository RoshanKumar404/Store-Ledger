import { AppDatabase } from './database';
import { NodeSqliteDriver } from './drivers/node-driver';
import type { UserRole } from '@kirana/shared';

export * from './index';
export { NodeSqliteDriver } from './drivers/node-driver';

/**
 * Factory for fast, isolated in-memory testing in Node.js
 * Isolated from production React Native mobile runtime bundle.
 */
export async function createTestDatabase(role: UserRole = 'OWNER'): Promise<AppDatabase> {
  const driver = NodeSqliteDriver.createInMemory();
  const db = new AppDatabase(driver, role);
  await db.init();
  return db;
}
