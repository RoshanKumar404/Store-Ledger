import { z } from 'zod';
import {
  PAYMENT_MODES,
  STOCK_REASONS,
  LEDGER_REASONS,
  STOCK_REQUEST_REASONS,
  REVIEW_DECISIONS,
  SALE_REVIEW_DECISIONS,
  EXPENSE_CATEGORIES,
  EXPENSE_PAID_FROM,
  SUPPLIER_PAYMENT_METHODS,
  ATTENDANCE_KINDS,
  ATTENDANCE_STATUSES,
} from '../constants/ops.js';
import { LIMITS, BILL_NO_REGEX, CUSTOMER_NO_REGEX, GSTIN_REGEX } from '../constants/protocol.js';
import { toBaseMilli } from '../math/units.js';

// ==========================================
// 1. PRODUCT OPS
// ==========================================

export const ProductCreatePayloadSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().trim().min(LIMITS.NAME_MIN_LENGTH).max(LIMITS.NAME_MAX_LENGTH),
    unit: z.string().trim().min(1).max(20),
    price_paise: z.number().int().min(0).max(LIMITS.MAX_PRICE_PAISE),
    low_stock_milli: z.number().int().min(0).max(LIMITS.MAX_QUANTITY_MILLI).default(0),
    barcode: z.string().trim().max(LIMITS.BARCODE_MAX_LENGTH).nullable().optional(),
  })
  .strict();

export type ProductCreatePayload = z.infer<typeof ProductCreatePayloadSchema>;

export const ProductPatchFieldsSchema = z
  .object({
    name: z.string().trim().min(LIMITS.NAME_MIN_LENGTH).max(LIMITS.NAME_MAX_LENGTH).optional(),
    unit: z.string().trim().min(1).max(20).optional(),
    price_paise: z.number().int().min(0).max(LIMITS.MAX_PRICE_PAISE).optional(),
    low_stock_milli: z.number().int().min(0).max(LIMITS.MAX_QUANTITY_MILLI).optional(),
    barcode: z.string().trim().max(LIMITS.BARCODE_MAX_LENGTH).nullable().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Patch must contain at least one field to update',
  });

export const ProductPatchPayloadSchema = z
  .object({
    id: z.string().uuid(),
    baseSeq: z.number().int().nonnegative(),
    deviceId: z.string().min(1).max(120),
    fields: ProductPatchFieldsSchema,
  })
  .strict();

export type ProductPatchPayload = z.infer<typeof ProductPatchPayloadSchema>;

export const ProductDeletePayloadSchema = z
  .object({
    id: z.string().uuid(),
  })
  .strict();

export type ProductDeletePayload = z.infer<typeof ProductDeletePayloadSchema>;

// ==========================================
// 2. CUSTOMER OPS
// ==========================================

export const ProductUnitUpsertPayloadSchema = z
  .object({
    id: z.string().uuid(),
    product_id: z.string().uuid(),
    name: z.string().trim().min(1).max(32),
    factor_milli: z.number().int().positive().max(LIMITS.MAX_QUANTITY_MILLI),
    price_paise: z.number().int().nonnegative().max(LIMITS.MAX_PRICE_PAISE),
    barcode: z.string().trim().max(64).nullable().optional(),
  })
  .strict();

export type ProductUnitUpsertPayload = z.infer<typeof ProductUnitUpsertPayloadSchema>;

export const ProductUnitArchivePayloadSchema = z
  .object({
    id: z.string().uuid(),
    archived_at: z.number().int(),
  })
  .strict();

export type ProductUnitArchivePayload = z.infer<typeof ProductUnitArchivePayloadSchema>;

export const CustomerCreatePayloadSchema = z
  .object({
    id: z.string().uuid(),
    customer_no: z.string().regex(CUSTOMER_NO_REGEX).nullable().optional(),
    name: z.string().trim().min(LIMITS.NAME_MIN_LENGTH).max(LIMITS.NAME_MAX_LENGTH),
    phone: z.string().trim().max(LIMITS.PHONE_MAX_LENGTH).nullable().optional(),
  })
  .strict();

export type CustomerCreatePayload = z.infer<typeof CustomerCreatePayloadSchema>;

export const CustomerPatchFieldsSchema = z
  .object({
    name: z.string().trim().min(LIMITS.NAME_MIN_LENGTH).max(LIMITS.NAME_MAX_LENGTH).optional(),
    phone: z.string().trim().max(LIMITS.PHONE_MAX_LENGTH).nullable().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Patch must contain at least one field to update',
  });

export const CustomerPatchPayloadSchema = z
  .object({
    id: z.string().uuid(),
    baseSeq: z.number().int().nonnegative(),
    deviceId: z.string().min(1).max(120),
    fields: CustomerPatchFieldsSchema,
  })
  .strict();

export type CustomerPatchPayload = z.infer<typeof CustomerPatchPayloadSchema>;

export const CustomerDeletePayloadSchema = z
  .object({
    id: z.string().uuid(),
  })
  .strict();

export type CustomerDeletePayload = z.infer<typeof CustomerDeletePayloadSchema>;

// ==========================================
// 3. TRANSACTION OPS: CREATE_SALE
// ==========================================

export const SaleItemSchema = z
  .object({
    id: z.string().uuid(),
    sale_id: z.string().uuid(),
    product_id: z.string().uuid(),
    qty_milli: z.number().int().positive().max(LIMITS.MAX_QUANTITY_MILLI),
    unit_price_paise: z.number().int().nonnegative().max(LIMITS.MAX_PRICE_PAISE),
    line_total_paise: z.number().int().nonnegative().max(LIMITS.MAX_PRICE_PAISE),
    unit_id: z.string().uuid().nullable().optional(),
    unit_name: z.string().trim().max(32).optional(),
    unit_factor_milli: z.number().int().positive().max(LIMITS.MAX_QUANTITY_MILLI).optional(),
    base_qty_milli: z.number().int().positive().max(LIMITS.MAX_QUANTITY_MILLI).optional(),
  })
  .strict()
  .refine(
    (item) => {
      if (item.base_qty_milli === undefined) return true;
      const factor = item.unit_factor_milli ?? 1000;
      try {
        return item.base_qty_milli === toBaseMilli(item.qty_milli, factor);
      } catch {
        return false;
      }
    },
    { message: 'base_qty_milli must equal toBaseMilli(qty_milli, unit_factor_milli)' },
  );

export type SaleItem = z.infer<typeof SaleItemSchema>;

export const StockMovementSchema = z
  .object({
    id: z.string().uuid(),
    product_id: z.string().uuid(),
    delta_milli: z
      .number()
      .int()
      .refine((val) => val !== 0, { message: 'delta_milli cannot be zero' }),
    reason: z.enum(STOCK_REASONS),
    ref_id: z.string().nullable().optional(),
    at: z.number().int(),
  })
  .strict();

export type StockMovement = z.infer<typeof StockMovementSchema>;

export const LedgerEntrySchema = z
  .object({
    id: z.string().uuid(),
    customer_id: z.string().uuid(),
    delta_paise: z
      .number()
      .int()
      .refine((val) => val !== 0, { message: 'delta_paise cannot be zero' }),
    reason: z.enum(LEDGER_REASONS),
    ref_id: z.string().nullable().optional(),
    at: z.number().int(),
  })
  .strict();

export type LedgerEntry = z.infer<typeof LedgerEntrySchema>;

export const CreateSalePayloadSchema = z
  .object({
    sale: z
      .object({
        id: z.string().uuid(),
        bill_no: z.string().regex(BILL_NO_REGEX).nullable().optional(),
        customer_id: z.string().uuid().nullable().optional(),
        total_paise: z.number().int().nonnegative().max(LIMITS.MAX_PRICE_PAISE),
        payment: z.enum(PAYMENT_MODES),
        sold_at: z.number().int(),
      })
      .strict(),
    items: z.array(SaleItemSchema).min(1, 'Sale must contain at least one item'),
    movements: z.array(StockMovementSchema).min(1, 'Sale must contain at least one stock movement'),
    ledger_entry: LedgerEntrySchema.nullable().optional(),
  })
  .strict();

export type CreateSalePayload = z.infer<typeof CreateSalePayloadSchema>;

export const ExportLogPayloadSchema = z
  .object({
    id: z.string().uuid(),
    dataset: z.enum(['BILLS', 'BILL_ITEMS', 'UDHAAR', 'STOCK', 'EXPENSES', 'PURCHASES']),
    from_ms: z.number().int().nullable().optional(),
    to_ms: z.number().int().nullable().optional(),
    row_count: z.number().int().nonnegative(),
    exported_at: z.number().int(),
  })
  .strict();

export type ExportLogPayload = z.infer<typeof ExportLogPayloadSchema>;

export const ShopProfilePatchSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    address: z.string().trim().max(200).nullable().optional(),
    phone: z.string().trim().max(20).nullable().optional(),
    gstin: z.string().trim().regex(GSTIN_REGEX, 'GSTIN must be 15 uppercase alphanumeric characters').nullable().optional(),
    bill_footer: z.string().trim().max(120).nullable().optional(),
    bill_show_staff: z.boolean().optional(),
    bill_width: z.enum(['MM80', 'A4']).optional(),
    office_start_time: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Start time must be HH:MM (24h)')
      .nullable()
      .optional(),
    office_end_time: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'End time must be HH:MM (24h)')
      .nullable()
      .optional(),
  })
  .strict();

export type ShopProfilePatch = z.infer<typeof ShopProfilePatchSchema>;

// ==========================================
// 4. STOCK & PAYMENT OPS
// ==========================================

export const AddStockPayloadSchema = z
  .object({
    id: z.string().uuid(),
    product_id: z.string().uuid(),
    delta_milli: z.number().int().positive().max(LIMITS.MAX_QUANTITY_MILLI),
    reason: z.enum(['PURCHASE', 'ADJUSTMENT']).default('PURCHASE'),
    at: z.number().int(),
    unit_cost_paise: z.number().int().nonnegative().max(LIMITS.MAX_PRICE_PAISE).optional(),
    entry_unit_id: z.string().uuid().nullable().optional(),
    entry_unit_name: z.string().trim().max(32).nullable().optional(),
    entry_factor_milli: z.number().int().positive().max(LIMITS.MAX_QUANTITY_MILLI).optional(),
    entry_qty_milli: z.number().int().positive().max(LIMITS.MAX_QUANTITY_MILLI).optional(),
  })
  .strict()
  .refine(
    (d) => {
      if (d.entry_qty_milli === undefined && d.entry_factor_milli === undefined) return true;
      if (d.entry_qty_milli === undefined || d.entry_factor_milli === undefined) return false;
      try {
        return d.delta_milli === toBaseMilli(d.entry_qty_milli, d.entry_factor_milli);
      } catch {
        return false;
      }
    },
    { message: 'delta_milli must equal toBaseMilli(entry_qty_milli, entry_factor_milli)' },
  )
  .refine((d) => d.unit_cost_paise === undefined || d.reason === 'PURCHASE', {
    message: 'unit_cost_paise is only valid for stock purchases',
  });

export type AddStockPayload = z.infer<typeof AddStockPayloadSchema>;

export const StockCountPayloadSchema = z
  .object({
    productId: z.string().uuid(),
    countedMilli: z.number().int().nonnegative().max(LIMITS.MAX_QUANTITY_MILLI),
    movementId: z.string().uuid().optional(),
  })
  .strict();

export type StockCountPayload = z.infer<typeof StockCountPayloadSchema>;

export const RecordPaymentPayloadSchema = z
  .object({
    id: z.string().uuid(),
    customer_id: z.string().uuid(),
    amount_paise: z.number().int().positive().max(LIMITS.MAX_PRICE_PAISE),
    at: z.number().int(),
    ref_id: z.string().nullable().optional(),
  })
  .strict();

export type RecordPaymentPayload = z.infer<typeof RecordPaymentPayloadSchema>;

// ==========================================
// 5. WHOLESALE STOCK REQUEST & APPROVAL OPS
// ==========================================

export const StockRequestCreatePayloadSchema = z
  .object({
    id: z.string().uuid(),
    product_id: z.string().uuid(),
    delta_milli: z
      .number()
      .int()
      .min(-LIMITS.MAX_QUANTITY_MILLI)
      .max(LIMITS.MAX_QUANTITY_MILLI)
      .refine((val) => val !== 0, { message: 'delta_milli cannot be zero' }),
    reason: z.enum(STOCK_REQUEST_REASONS),
    note: z.string().trim().max(240).nullable().optional(),
    requested_at: z.number().int(),
    entry_unit_id: z.string().uuid().nullable().optional(),
    entry_unit_name: z.string().trim().max(32).nullable().optional(),
    entry_factor_milli: z.number().int().positive().max(LIMITS.MAX_QUANTITY_MILLI).optional(),
    entry_qty_milli: z.number().int().positive().max(LIMITS.MAX_QUANTITY_MILLI).optional(),
  })
  .strict()
  .refine(
    (d) => {
      if (d.entry_qty_milli === undefined && d.entry_factor_milli === undefined) return true;
      if (d.entry_qty_milli === undefined || d.entry_factor_milli === undefined) return false;
      try {
        return Math.abs(d.delta_milli) === toBaseMilli(d.entry_qty_milli, d.entry_factor_milli);
      } catch {
        return false;
      }
    },
    { message: 'abs(delta_milli) must equal toBaseMilli(entry_qty_milli, entry_factor_milli)' },
  );

export type StockRequestCreatePayload = z.infer<typeof StockRequestCreatePayloadSchema>;

export const StockRequestDecidePayloadSchema = z
  .object({
    request_id: z.string().uuid(),
    decision: z.enum(REVIEW_DECISIONS),
    movement_id: z.string().uuid().optional(),
    approved_delta_milli: z.number().int().min(-LIMITS.MAX_QUANTITY_MILLI).max(LIMITS.MAX_QUANTITY_MILLI).optional(),
    purchase: z.object({
      id: z.string().uuid(),
      supplier_id: z.string().uuid(),
      total_paise: z.number().int().positive().max(LIMITS.MAX_PRICE_PAISE),
      unit_cost_paise: z.number().int().nonnegative().max(LIMITS.MAX_PRICE_PAISE),
      invoice_no: z.string().trim().max(80).nullable().optional(),
      paid_now_paise: z.number().int().nonnegative().max(LIMITS.MAX_PRICE_PAISE),
      payment_id: z.string().uuid().nullable().optional(),
      payment_method: z.enum(SUPPLIER_PAYMENT_METHODS).nullable().optional(),
    }).strict().optional(),
    review_note: z.string().trim().max(240).nullable().optional(),
    reviewed_at: z.number().int(),
  })
  .strict()
  .refine((d) => d.decision !== 'APPROVED' || (d.approved_delta_milli === undefined || d.approved_delta_milli !== 0), {
    message: 'approved_delta_milli cannot be zero',
  })
  .refine((d) => !d.purchase || d.decision === 'APPROVED', {
    message: 'Purchase details require an approved stock request',
  })
  .refine((d) => !d.purchase || d.purchase.paid_now_paise <= d.purchase.total_paise, {
    message: 'Payment cannot exceed purchase total',
  })
  .refine((d) => !d.purchase || (d.purchase.paid_now_paise === 0
    ? !d.purchase.payment_id && !d.purchase.payment_method
    : !!d.purchase.payment_id && !!d.purchase.payment_method), {
    message: 'A positive payment requires an id and payment method',
  });

export type StockRequestDecidePayload = z.infer<typeof StockRequestDecidePayloadSchema>;

// ==========================================
// 6. EXPENSE OPS (§SH-04)
// ==========================================

export const ExpenseCreatePayloadSchema = z
  .object({
    id: z.string().uuid(),
    category: z.enum(EXPENSE_CATEGORIES),
    amount_paise: z.number().int().positive().max(LIMITS.MAX_PRICE_PAISE),
    paid_from: z.enum(EXPENSE_PAID_FROM),
    note: z.string().trim().max(240).nullable().optional(),
    spent_at: z.number().int(),
  })
  .strict();

export type ExpenseCreatePayload = z.infer<typeof ExpenseCreatePayloadSchema>;

export const ExpenseReviewPayloadSchema = z
  .object({
    expense_id: z.string().uuid(),
    decision: z.enum(REVIEW_DECISIONS),
    note: z.string().trim().max(240).nullable().optional(),
    reviewed_at: z.number().int(),
  })
  .strict();

export type ExpenseReviewPayload = z.infer<typeof ExpenseReviewPayloadSchema>;

// ==========================================
// 7. SUPPLIER OPS (§SH-04)
// ==========================================

export const SupplierCreatePayloadSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().trim().min(LIMITS.NAME_MIN_LENGTH).max(LIMITS.NAME_MAX_LENGTH),
    phone: z.string().trim().max(LIMITS.PHONE_MAX_LENGTH).nullable().optional(),
  })
  .strict();

export type SupplierCreatePayload = z.infer<typeof SupplierCreatePayloadSchema>;

export const SupplierPatchFieldsSchema = z
  .object({
    name: z.string().trim().min(LIMITS.NAME_MIN_LENGTH).max(LIMITS.NAME_MAX_LENGTH).optional(),
    phone: z.string().trim().max(LIMITS.PHONE_MAX_LENGTH).nullable().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Patch must contain at least one field to update',
  });

export const SupplierPatchPayloadSchema = z
  .object({
    id: z.string().uuid(),
    baseSeq: z.number().int().nonnegative(),
    deviceId: z.string().min(1).max(120),
    fields: SupplierPatchFieldsSchema,
  })
  .strict();

export type SupplierPatchPayload = z.infer<typeof SupplierPatchPayloadSchema>;

export const SupplierDeletePayloadSchema = z
  .object({
    id: z.string().uuid(),
  })
  .strict();

export type SupplierDeletePayload = z.infer<typeof SupplierDeletePayloadSchema>;

// ==========================================
// 8. PURCHASE & SUPPLIER PAYMENT OPS (§SH-04)
// ==========================================

export const PurchaseItemSchema = z
  .object({
    id: z.string().uuid(),
    product_id: z.string().uuid(),
    qty_milli: z.number().int().positive().max(LIMITS.MAX_QUANTITY_MILLI),
    unit_cost_paise: z.number().int().nonnegative().max(LIMITS.MAX_PRICE_PAISE),
  })
  .strict();

export type PurchaseItem = z.infer<typeof PurchaseItemSchema>;

export const PurchaseCreatePayloadSchema = z
  .object({
    id: z.string().uuid(),
    supplier_id: z.string().uuid(),
    total_paise: z.number().int().nonnegative().max(LIMITS.MAX_PRICE_PAISE),
    bought_at: z.number().int(),
    invoice_no: z.string().trim().max(80).nullable().optional(),
    stock_already_added: z.boolean().optional(),
    cost_already_added: z.boolean().optional(),
    paid_now_paise: z.number().int().nonnegative().max(LIMITS.MAX_PRICE_PAISE).optional(),
    payment_id: z.string().uuid().nullable().optional(),
    payment_method: z.enum(SUPPLIER_PAYMENT_METHODS).nullable().optional(),
    items: z.array(PurchaseItemSchema).min(1, 'Purchase must contain at least one item'),
  })
  .strict()
  .refine((d) => (d.paid_now_paise ?? 0) <= d.total_paise, { message: 'Payment cannot exceed purchase total' })
  .refine((d) => (d.paid_now_paise ?? 0) === 0
    ? !d.payment_id && !d.payment_method
    : !!d.payment_id && !!d.payment_method, { message: 'A positive payment requires an id and payment method' });

export type PurchaseCreatePayload = z.infer<typeof PurchaseCreatePayloadSchema>;

export const SupplierPaymentPayloadSchema = z
  .object({
    id: z.string().uuid(),
    supplier_id: z.string().uuid(),
    purchase_id: z.string().uuid().nullable().optional(),
    amount_paise: z.number().int().positive().max(LIMITS.MAX_PRICE_PAISE),
    method: z.enum(SUPPLIER_PAYMENT_METHODS),
    paid_at: z.number().int(),
  })
  .strict();

export type SupplierPaymentPayload = z.infer<typeof SupplierPaymentPayloadSchema>;

// ==========================================
// 9. REVIEWS & CASH CLOSE OPS (§SH-04)
// ==========================================

export const SaleReviewPayloadSchema = z
  .object({
    id: z.string().uuid(),
    sale_id: z.string().uuid(),
    decision: z.enum(SALE_REVIEW_DECISIONS),
    note: z.string().trim().max(240).nullable().optional(),
    reviewed_at: z.number().int(),
  })
  .strict();

export type SaleReviewPayload = z.infer<typeof SaleReviewPayloadSchema>;

export const SaleEditPayloadSchema = z
  .object({
    sale_id: z.string().uuid(),
    customer_id: z.string().uuid().nullable().optional(),
    payment: z.enum(PAYMENT_MODES),
    total_paise: z.number().int().nonnegative().max(LIMITS.MAX_PRICE_PAISE),
    edited_at: z.number().int(),
    items: z.array(SaleItemSchema).min(1, 'Edited sale must contain at least one item'),
    review_id: z.string().uuid().optional(),
    mark_verified: z.boolean().optional(),
  })
  .strict();

export type SaleEditPayload = z.infer<typeof SaleEditPayloadSchema>;

export const StockReviewPayloadSchema = z
  .object({
    movement_id: z.string().uuid(),
    decision: z.enum(REVIEW_DECISIONS),
    note: z.string().trim().max(240).nullable().optional(),
    unit_cost_paise: z.number().int().nonnegative().max(LIMITS.MAX_PRICE_PAISE).nullable().optional(),
    amount_paid_paise: z.number().int().nonnegative().max(LIMITS.MAX_PRICE_PAISE).nullable().optional(),
    supplier_id: z.string().uuid().nullable().optional(),
    reviewed_at: z.number().int(),
  })
  .strict();

export type StockReviewPayload = z.infer<typeof StockReviewPayloadSchema>;

export const CashClosePayloadSchema = z
  .object({
    id: z.string().uuid(),
    business_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD'),
    counted_paise: z.number().int().nonnegative().max(LIMITS.MAX_PRICE_PAISE),
    note: z.string().trim().max(240).nullable().optional(),
    closed_at: z.number().int(),
  })
  .strict();

export type CashClosePayload = z.infer<typeof CashClosePayloadSchema>;

export const AttendanceEventPayloadSchema = z
  .object({
    id: z.string().uuid(),
    user_id: z.string().uuid(),
    kind: z.enum(ATTENDANCE_KINDS),
    status: z.enum(ATTENDANCE_STATUSES).nullable().optional(),
    at: z.number().int(),
    note: z.string().trim().max(200).nullable().optional(),
  })
  .strict()
  .refine(
    (d) => (d.kind === 'MARK') === (d.status !== undefined && d.status !== null),
    { message: 'status is required if and only if kind is MARK' },
  );

export type AttendanceEventPayload = z.infer<typeof AttendanceEventPayloadSchema>;
