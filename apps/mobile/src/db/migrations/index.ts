import type { IMigration } from './migration.interface';
import { migration001 } from './001_initial_schema';
import { migration002 } from './002_expenses_and_purchases';
import { migration003 } from './003_stock_requests';
import { migration004 } from './004_v3_projections_and_reviews';

export * from './migration.interface';
export * from './001_initial_schema';
export * from './002_expenses_and_purchases';
export * from './003_stock_requests';
export * from './004_v3_projections_and_reviews';

/**
 * Sequential list of all migrations in ascending order.
 * Migrations are append-only and never modified after release.
 */
export const migrations: IMigration[] = [
  migration001,
  migration002,
  migration003,
  migration004,
];
