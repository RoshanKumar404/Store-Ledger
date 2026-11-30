import type { ISqliteDriver } from './drivers/driver.interface';
import type { IMigration } from './migrations/migration.interface';
import { migrations as defaultMigrations } from './migrations';
import type { UserRole } from '@kirana/shared';

export interface MigrationResult {
  previousVersion: number;
  currentVersion: number;
  appliedCount: number;
}

/**
 * Migrator
 *
 * Manages incremental SQLite migrations using PRAGMA user_version.
 * Conforms to Single Responsibility Principle (SRP).
 */
export class Migrator {
  private driver: ISqliteDriver;
  private migrationsList: IMigration[];
  private role: UserRole;

  constructor(
    driver: ISqliteDriver,
    role: UserRole = 'OWNER',
    migrationsList: IMigration[] = defaultMigrations,
  ) {
    this.driver = driver;
    this.role = role;
    this.migrationsList = [...migrationsList].sort((a, b) => a.version - b.version);
  }

  /**
   * Get the current database schema version
   */
  async getCurrentVersion(): Promise<number> {
    const row = await this.driver.getFirstAsync<{ user_version: number }>('PRAGMA user_version;');
    return row?.user_version ?? 0;
  }

  /**
   * Run all pending migrations in sequential order inside exclusive transactions
   */
  async migrate(): Promise<MigrationResult> {
    const previousVersion = await this.getCurrentVersion();
    let currentVersion = previousVersion;
    let appliedCount = 0;

    for (const migration of this.migrationsList) {
      if (migration.version > currentVersion) {
        // Execute migration with role profile and update user_version
        await migration.up(this.driver, this.role);
        await this.driver.execAsync(`PRAGMA user_version = ${migration.version};`);
        currentVersion = migration.version;
        appliedCount++;
      }
    }

    return {
      previousVersion,
      currentVersion,
      appliedCount,
    };
  }
}
