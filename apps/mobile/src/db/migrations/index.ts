import type { IMigration } from './migration.interface';
import { migration001 } from './001_initial_schema';
import { migration002 } from './002_expenses_and_purchases';
import { migration003 } from './003_stock_requests';
import { migration004 } from './004_v3_projections_and_reviews';
import { migration005 } from './005_v31_bills_customers_shop';
import { migration006 } from './006_expense_review';
import { migration007 } from './007_office_hours';
import { migration008 } from './008_ensure_sale_columns';
import { migration009 } from './009_v32_multi_unit';
import { migration010 } from './010_ensure_v32_multi_unit';
import { migration011 } from './011_v33_analytics_and_attendance';
import { migration012 } from './012_purchase_bill_attachment';
import { migration013 } from './013_supplier_payment_purchase_link';
import { migration014 } from './014_stock_purchase_movement_link';

export * from './migration.interface';
export * from './001_initial_schema';
export * from './002_expenses_and_purchases';
export * from './003_stock_requests';
export * from './004_v3_projections_and_reviews';
export * from './005_v31_bills_customers_shop';
export * from './006_expense_review';
export * from './007_office_hours';
export * from './008_ensure_sale_columns';
export * from './009_v32_multi_unit';
export * from './010_ensure_v32_multi_unit';
export * from './011_v33_analytics_and_attendance';
export * from './012_purchase_bill_attachment';
export * from './013_supplier_payment_purchase_link';
export * from './014_stock_purchase_movement_link';

/**
 * Sequential list of all migrations in ascending order.
 * Migrations are append-only and never modified after release.
 */
export const migrations: IMigration[] = [
  migration001,
  migration002,
  migration003,
  migration004,
  migration005,
  migration006,
  migration007,
  migration008,
  migration009,
  migration010,
  migration011,
  migration012,
  migration013,
  migration014,
];
