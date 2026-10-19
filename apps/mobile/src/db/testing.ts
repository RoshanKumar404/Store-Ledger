import { AppDatabase } from './database';
import { NodeSqliteDriver } from './drivers/node-driver';

export * from './index';
export { NodeSqliteDriver } from './drivers/node-driver';

/**
 * Factory for fast, isolated in-memory testing in Node.js
 * Isolated from production React Native mobile runtime bundle.
 */
export async function createTestDatabase(): Promise<AppDatabase> {
  const driver = NodeSqliteDriver.createInMemory();
  const db = new AppDatabase(driver);
  await db.init();
  return db;
}
