import type { ISqliteDriver } from '../drivers/driver.interface';
import type { UserRole } from '@kirana/shared';

/**
 * Migration Interface
 *
 * Each migration represents a discrete, forward-only schema increment.
 * Migrations are tracked via SQLite PRAGMA user_version.
 */
export interface IMigration {
  version: number;
  name: string;
  up(driver: ISqliteDriver, role?: UserRole): Promise<void>;
}
