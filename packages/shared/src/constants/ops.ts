/**
 * Operation Types and Enumerations
 * Single Source of Truth (§SH-02)
 */

export const OP_TYPES = {
  PRODUCT_CREATE: 'PRODUCT_CREATE',
  PRODUCT_PATCH: 'PRODUCT_PATCH',
  PRODUCT_DELETE: 'PRODUCT_DELETE',
  PRODUCT_UNIT_UPSERT: 'PRODUCT_UNIT_UPSERT',
  PRODUCT_UNIT_ARCHIVE: 'PRODUCT_UNIT_ARCHIVE',
  CUSTOMER_CREATE: 'CUSTOMER_CREATE',
  CUSTOMER_PATCH: 'CUSTOMER_PATCH',
  CUSTOMER_DELETE: 'CUSTOMER_DELETE',
  CREATE_SALE: 'CREATE_SALE',
  ADD_STOCK: 'ADD_STOCK',
  STOCK_COUNT: 'STOCK_COUNT',
  RECORD_PAYMENT: 'RECORD_PAYMENT',
  STOCK_REQUEST_CREATE: 'STOCK_REQUEST_CREATE',
  STOCK_REQUEST_DECIDE: 'STOCK_REQUEST_DECIDE',
  EXPENSE_CREATE: 'EXPENSE_CREATE',
  SUPPLIER_CREATE: 'SUPPLIER_CREATE',
  SUPPLIER_PATCH: 'SUPPLIER_PATCH',
  SUPPLIER_DELETE: 'SUPPLIER_DELETE',
  PURCHASE_CREATE: 'PURCHASE_CREATE',
  SUPPLIER_PAYMENT: 'SUPPLIER_PAYMENT',
  SALE_REVIEW: 'SALE_REVIEW',
  SALE_EDIT: 'SALE_EDIT',
  STOCK_REVIEW: 'STOCK_REVIEW',
  EXPENSE_REVIEW: 'EXPENSE_REVIEW',
  CASH_CLOSE: 'CASH_CLOSE',
  EXPORT_LOG: 'EXPORT_LOG',
  ATTENDANCE_EVENT: 'ATTENDANCE_EVENT',
} as const;

export type OpType = (typeof OP_TYPES)[keyof typeof OP_TYPES];

export const PRODUCT_UNITS = ['pc', 'kg', 'l', 'g', 'ml', 'pkt', 'box', 'bottle', 'doz', 'm'] as const;
export type ProductUnit = (typeof PRODUCT_UNITS)[number] | (string & {});

export const PAYMENT_MODES = ['CASH', 'UPI', 'CREDIT'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const STOCK_REASONS = ['SALE', 'PURCHASE', 'ADJUSTMENT', 'COUNT'] as const;
export type StockReason = (typeof STOCK_REASONS)[number];

export const LEDGER_REASONS = ['CREDIT_SALE', 'PAYMENT', 'ADJUSTMENT'] as const;
export type LedgerReason = (typeof LEDGER_REASONS)[number];

export const USER_ROLES = ['OWNER', 'SALESMAN', 'STOREMAN'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const REVIEW_DECISIONS = ['APPROVED', 'REJECTED'] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

export const SALE_REVIEW_DECISIONS = ['VERIFIED', 'VOIDED'] as const;
export type SaleReviewDecision = (typeof SALE_REVIEW_DECISIONS)[number];

export const SALE_FLAGS = [
  'PRICE_DIFF',
  'CREDIT_LIMIT',
  'FUTURE_TIME',
  'NEGATIVE_STOCK',
] as const;
export type SaleFlag = (typeof SALE_FLAGS)[number];

export const EXPENSE_CATEGORIES = [
  'RENT',
  'POWER',
  'TRANSPORT',
  'SALARY',
  'REPAIR',
  'TEA_SNACKS',
  'OTHER',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_PAID_FROM = ['TILL', 'OWNER'] as const;
export type ExpensePaidFrom = (typeof EXPENSE_PAID_FROM)[number];

export const SUPPLIER_PAYMENT_METHODS = ['CASH', 'UPI', 'BANK'] as const;
export type SupplierPaymentMethod = (typeof SUPPLIER_PAYMENT_METHODS)[number];

export const SUPPLIER_PATCH_ALLOWLIST = ['name', 'phone'] as const;
export type SupplierPatchField = (typeof SUPPLIER_PATCH_ALLOWLIST)[number];

export const STOCK_REQUEST_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type StockRequestStatus = (typeof STOCK_REQUEST_STATUSES)[number];

export const STOCK_REQUEST_REASONS = [
  'PURCHASE',
  'DAMAGE',
  'RETURN',
  'ADJUSTMENT',
  'COUNT',
] as const;
export type StockRequestReason = (typeof STOCK_REQUEST_REASONS)[number];

/**
 * Strict database column allowlists for dynamic PATCH operations (§8.2)
 */
export const PRODUCT_PATCH_ALLOWLIST = [
  'name',
  'unit',
  'price_paise',
  'low_stock_milli',
  'barcode',
] as const;

export type ProductPatchField = (typeof PRODUCT_PATCH_ALLOWLIST)[number];

export const CUSTOMER_PATCH_ALLOWLIST = ['name', 'phone'] as const;
export type CustomerPatchField = (typeof CUSTOMER_PATCH_ALLOWLIST)[number];

export const ATTENDANCE_KINDS = ['CHECK_IN', 'CHECK_OUT', 'MARK'] as const;
export type AttendanceKind = (typeof ATTENDANCE_KINDS)[number];

export const ATTENDANCE_STATUSES = ['PRESENT', 'ABSENT', 'HALF_DAY', 'LEAVE', 'OFF'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];
