import { z } from 'zod';
import type { UserRole, OpType } from './constants/ops.js';

/**
 * Strict Permission Flags Schema (§2.2)
 * Stored in app_user.permissions (jsonb). Unknown keys are strictly rejected.
 */
export const PermissionFlagsSchema = z
  .object({
    sell: z.boolean().default(false),
    sell_credit: z.boolean().default(false),
    credit_limit_paise: z.number().int().min(0).default(0),
    discount_max_pct: z.number().int().min(0).max(50).default(0),
    stock_view: z.boolean().default(false),
    stock_propose: z.boolean().default(false),
    stock_direct: z.boolean().default(false),
    price_view: z.boolean().default(false),
    customer_add: z.boolean().default(false),
    expense_add: z.boolean().default(false),
  })
  .strict();

export type PermissionFlags = z.infer<typeof PermissionFlagsSchema>;

/**
 * Role Defaults (§2.3)
 */
export const ROLE_DEFAULT_PERMISSIONS: Record<Exclude<UserRole, 'OWNER'>, PermissionFlags> = {
  SALESMAN: {
    sell: true,
    sell_credit: false,
    credit_limit_paise: 0,
    discount_max_pct: 0,
    stock_view: true,
    stock_propose: true,
    stock_direct: false,
    price_view: true,
    customer_add: true,
    expense_add: true,
  },
  STOREMAN: {
    sell: false,
    sell_credit: false,
    credit_limit_paise: 0,
    discount_max_pct: 0,
    stock_view: true,
    stock_propose: true,
    stock_direct: false,
    price_view: false,
    customer_add: false,
    expense_add: false,
  },
};

export interface UserContext {
  id: string;
  shopId: string;
  role: UserRole;
  permissions?: Partial<PermissionFlags>;
  active?: boolean;
}

/**
 * Op Permission Matrix (§5)
 * Maps every OpType to the required role or permission flag check.
 */
export type PermissionCheck =
  | { type: 'ROLE_OWNER' }
  | { type: 'FLAG'; flag: keyof PermissionFlags; roles?: UserRole[] }
  | { type: 'ALWAYS_STAFF' };

export const OP_PERMISSIONS: Record<OpType, PermissionCheck> = {
  PRODUCT_CREATE: { type: 'ROLE_OWNER' },
  PRODUCT_PATCH: { type: 'ROLE_OWNER' },
  PRODUCT_DELETE: { type: 'ROLE_OWNER' },
  PRODUCT_UNIT_UPSERT: { type: 'ROLE_OWNER' },
  PRODUCT_UNIT_ARCHIVE: { type: 'ROLE_OWNER' },
  CUSTOMER_CREATE: { type: 'FLAG', flag: 'customer_add', roles: ['SALESMAN'] },
  CUSTOMER_PATCH: { type: 'ROLE_OWNER' },
  CUSTOMER_DELETE: { type: 'ROLE_OWNER' },
  CREATE_SALE: { type: 'FLAG', flag: 'sell', roles: ['SALESMAN'] },
  ADD_STOCK: { type: 'FLAG', flag: 'stock_propose', roles: ['SALESMAN', 'STOREMAN'] },
  STOCK_COUNT: { type: 'FLAG', flag: 'stock_propose', roles: ['SALESMAN', 'STOREMAN'] },
  RECORD_PAYMENT: { type: 'ROLE_OWNER' }, // D3: Not allowed for staff in v3
  EXPENSE_CREATE: { type: 'FLAG', flag: 'expense_add', roles: ['SALESMAN'] },
  SUPPLIER_CREATE: { type: 'ROLE_OWNER' },
  SUPPLIER_PATCH: { type: 'ROLE_OWNER' },
  SUPPLIER_DELETE: { type: 'ROLE_OWNER' },
  PURCHASE_CREATE: { type: 'ROLE_OWNER' },
  SUPPLIER_PAYMENT: { type: 'ROLE_OWNER' },
  SALE_REVIEW: { type: 'ROLE_OWNER' },
  SALE_EDIT: { type: 'FLAG', flag: 'sell', roles: ['SALESMAN'] },
  STOCK_REVIEW: { type: 'ROLE_OWNER' },
  EXPENSE_REVIEW: { type: 'ROLE_OWNER' },
  CASH_CLOSE: { type: 'ALWAYS_STAFF' },
  STOCK_REQUEST_CREATE: { type: 'FLAG', flag: 'stock_propose', roles: ['SALESMAN', 'STOREMAN'] },
  STOCK_REQUEST_DECIDE: { type: 'ROLE_OWNER' },
  EXPORT_LOG: { type: 'ROLE_OWNER' },
  ATTENDANCE_EVENT: { type: 'ALWAYS_STAFF' },
};

/**
 * Entity Visibility Matrix (§6.2)
 * Defines which columns / rows each role is allowed to see.
 */
export const ENTITY_VISIBILITY = {
  product: {
    OWNER: 'ALL',
    SALESMAN: ['id', 'name', 'unit', 'price_paise', 'low_stock_milli', 'barcode', 'deleted_at'],
    STOREMAN: ['id', 'name', 'unit', 'low_stock_milli', 'barcode', 'deleted_at'], // price_paise only if price_view
  },
  product_unit: {
    OWNER: 'ALL',
    SALESMAN: ['id', 'product_id', 'name', 'factor_milli', 'price_paise', 'barcode', 'archived_at'],
    STOREMAN: ['id', 'product_id', 'name', 'factor_milli', 'barcode', 'archived_at'],
  },
  stock_level: {
    OWNER: 'NONE', // Owner calculates from movements
    SALESMAN: 'FLAG_STOCK_VIEW',
    STOREMAN: 'ALWAYS',
  },
  stock_movement: {
    OWNER: 'ALL',
    SALESMAN: 'OWN_ONLY',
    STOREMAN: 'OWN_ONLY',
  },
  movement_review: {
    OWNER: 'ALL',
    SALESMAN: 'OWN_ONLY',
    STOREMAN: 'OWN_ONLY',
  },
  customer: {
    OWNER: 'ALL',
    SALESMAN: ['id', 'customer_no', 'name', 'phone', 'deleted_at'],
    STOREMAN: 'NONE',
  },
  customer_balance: {
    OWNER: 'NONE',
    SALESMAN: 'FLAG_SELL_CREDIT',
    STOREMAN: 'NONE',
  },
  ledger_entry: {
    OWNER: 'ALL',
    SALESMAN: 'NONE',
    STOREMAN: 'NONE',
  },
  sale: {
    OWNER: 'ALL',
    SALESMAN: 'OWN_ONLY',
    STOREMAN: 'NONE',
  },
  sale_item: {
    OWNER: 'ALL',
    SALESMAN: 'OWN_ONLY',
    STOREMAN: 'NONE',
  },
  sale_review: {
    OWNER: 'ALL',
    SALESMAN: 'OWN_ONLY',
    STOREMAN: 'NONE',
  },
  sale_flag: {
    OWNER: 'ALL',
    SALESMAN: 'NONE',
    STOREMAN: 'NONE',
  },
  sale_item_cost: {
    OWNER: 'ALL',
    SALESMAN: 'NONE',
    STOREMAN: 'NONE',
  },
  product_cost: {
    OWNER: 'ALL',
    SALESMAN: 'NONE',
    STOREMAN: 'NONE',
  },
  supplier: {
    OWNER: 'ALL',
    SALESMAN: 'NONE',
    STOREMAN: 'NONE',
  },
  purchase: {
    OWNER: 'ALL',
    SALESMAN: 'NONE',
    STOREMAN: 'NONE',
  },
  purchase_item: {
    OWNER: 'ALL',
    SALESMAN: 'NONE',
    STOREMAN: 'NONE',
  },
  supplier_payment: {
    OWNER: 'ALL',
    SALESMAN: 'NONE',
    STOREMAN: 'NONE',
  },
  expense: {
    OWNER: 'ALL',
    SALESMAN: 'OWN_ONLY',
    STOREMAN: 'NONE',
  },
  expense_review: {
    OWNER: 'ALL',
    SALESMAN: 'OWN_ONLY',
    STOREMAN: 'NONE',
  },
  cash_close: {
    OWNER: 'ALL',
    SALESMAN: 'OWN_WITHOUT_EXPECTED',
    STOREMAN: 'NONE',
  },
  audit_log: {
    OWNER: 'REST_ONLY',
    SALESMAN: 'NONE',
    STOREMAN: 'NONE',
  },
  stock_request: {
    OWNER: 'ALL',
    SALESMAN: 'OWN_ONLY',
    STOREMAN: 'OWN_ONLY',
  },
  shop_profile: {
    OWNER: 'ALL',
    SALESMAN: 'ALL',
    STOREMAN: 'ALL',
  },
  user_directory: {
    OWNER: 'ALL',
    SALESMAN: 'OWN_ONLY',
    STOREMAN: 'OWN_ONLY',
  },
  attendance_event: {
    OWNER: 'ALL',
    SALESMAN: 'OWN_ONLY',
    STOREMAN: 'OWN_ONLY',
  },
} as const;

export type UserAction =
  | keyof PermissionFlags
  | OpType
  | 'view_reports'
  | 'view_profit'
  | 'manage_staff'
  | 'manage_suppliers'
  | 'day_close'
  | 'verify_sales'
  | 'approve_stock'
  | 'approve_expenses'
  | 'export';

/**
 * Universal capability check (§2.4)
 * Single source of truth across client and server.
 */
export function can(user: UserContext | null | undefined, action: UserAction): boolean {
  if (!user || user.active === false) {
    return false;
  }

  // Owner has full capability for everything
  if (user.role === 'OWNER') {
    return true;
  }

  // Resolve user permissions with role defaults
  const defaults = ROLE_DEFAULT_PERMISSIONS[user.role as Exclude<UserRole, 'OWNER'>];
  const permissions: PermissionFlags = {
    ...defaults,
    ...(user.permissions || {}),
  };

  // 1. Direct permission flag check
  if (action in permissions) {
    return Boolean(permissions[action as keyof PermissionFlags]);
  }

  // 2. High-level business actions
  switch (action) {
    case 'view_reports':
    case 'view_profit':
    case 'manage_staff':
    case 'manage_suppliers':
    case 'verify_sales':
    case 'approve_stock':
    case 'approve_expenses':
    case 'export':
      return false; // Owner only (§2.1)

    case 'day_close':
      return user.role === 'SALESMAN';

    default:
      break;
  }

  // 3. Op-level permission checks
  const opCheck = OP_PERMISSIONS[action as OpType];
  if (opCheck) {
    if (opCheck.type === 'ROLE_OWNER') {
      return false;
    }
    if (opCheck.type === 'ALWAYS_STAFF') {
      return user.role === 'SALESMAN' || user.role === 'STOREMAN';
    }
    if (opCheck.type === 'FLAG') {
      if (opCheck.roles && !opCheck.roles.includes(user.role)) {
        return false;
      }
      return Boolean(permissions[opCheck.flag]);
    }
  }

  return false;
}
