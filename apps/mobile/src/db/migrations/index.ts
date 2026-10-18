import type { IMigration } from './migration.interface';
import { migration001 } from './001_initial_schema';

export * from './migration.interface';
export * from './001_initial_schema';

/**
 * Sequential list of all migrations in ascending order.
 * Migrations are append-only and never modified after release.
 */
export const migrations: IMigration[] = [migration001];
