import { z } from 'zod';
import { OP_TYPES } from '../constants/ops.js';
import { SYNC_STATUS, REJECT_REASON, LIMITS } from '../constants/protocol.js';
import { PermissionFlagsSchema } from '../permissions.js';
import {
  ProductCreatePayloadSchema,
  ProductPatchPayloadSchema,
  ProductDeletePayloadSchema,
  ProductUnitUpsertPayloadSchema,
  ProductUnitArchivePayloadSchema,
  CustomerCreatePayloadSchema,
  CustomerPatchPayloadSchema,
  CustomerDeletePayloadSchema,
  CreateSalePayloadSchema,
  AddStockPayloadSchema,
  StockCountPayloadSchema,
  RecordPaymentPayloadSchema,
  StockRequestCreatePayloadSchema,
  StockRequestDecidePayloadSchema,
  ExpenseCreatePayloadSchema,
  ExpenseReviewPayloadSchema,
  SupplierCreatePayloadSchema,
  SupplierPatchPayloadSchema,
  SupplierDeletePayloadSchema,
  PurchaseCreatePayloadSchema,
  SupplierPaymentPayloadSchema,
  SaleReviewPayloadSchema,
  SaleEditPayloadSchema,
  StockReviewPayloadSchema,
  CashClosePayloadSchema,
  ExportLogPayloadSchema,
  AttendanceEventPayloadSchema,
} from './ops.js';

export const PushOpSchema = z.discriminatedUnion('type', [
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.PRODUCT_CREATE),
      payload: ProductCreatePayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.PRODUCT_PATCH),
      payload: ProductPatchPayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.PRODUCT_DELETE),
      payload: ProductDeletePayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.PRODUCT_UNIT_UPSERT),
      payload: ProductUnitUpsertPayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.PRODUCT_UNIT_ARCHIVE),
      payload: ProductUnitArchivePayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.CUSTOMER_CREATE),
      payload: CustomerCreatePayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.CUSTOMER_PATCH),
      payload: CustomerPatchPayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.CUSTOMER_DELETE),
      payload: CustomerDeletePayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.CREATE_SALE),
      payload: CreateSalePayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.ADD_STOCK),
      payload: AddStockPayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.STOCK_COUNT),
      payload: StockCountPayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.RECORD_PAYMENT),
      payload: RecordPaymentPayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.STOCK_REQUEST_CREATE),
      payload: StockRequestCreatePayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.STOCK_REQUEST_DECIDE),
      payload: StockRequestDecidePayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.EXPENSE_CREATE),
      payload: ExpenseCreatePayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.EXPENSE_REVIEW),
      payload: ExpenseReviewPayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.SUPPLIER_CREATE),
      payload: SupplierCreatePayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.SUPPLIER_PATCH),
      payload: SupplierPatchPayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.SUPPLIER_DELETE),
      payload: SupplierDeletePayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.PURCHASE_CREATE),
      payload: PurchaseCreatePayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.SUPPLIER_PAYMENT),
      payload: SupplierPaymentPayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.SALE_REVIEW),
      payload: SaleReviewPayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.SALE_EDIT),
      payload: SaleEditPayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.STOCK_REVIEW),
      payload: StockReviewPayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.CASH_CLOSE),
      payload: CashClosePayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.EXPORT_LOG),
      payload: ExportLogPayloadSchema,
    })
    .strict(),
  z
    .object({
      opId: z.string().uuid(),
      type: z.literal(OP_TYPES.ATTENDANCE_EVENT),
      payload: AttendanceEventPayloadSchema,
    })
    .strict(),
]);

export type PushOp = z.infer<typeof PushOpSchema>;

export const PushRequestSchema = z
  .object({
    deviceId: z.string().min(1).max(120),
    ops: z
      .array(PushOpSchema)
      .min(1, 'Push batch must contain at least one operation')
      .max(
        LIMITS.MAX_OPS_PER_PUSH,
        `Push batch exceeds maximum of ${LIMITS.MAX_OPS_PER_PUSH} operations`,
      ),
  })
  .strict();

export type PushRequest = z.infer<typeof PushRequestSchema>;

export const OpResultSchema = z
  .object({
    opId: z.string().uuid(),
    status: z.enum([SYNC_STATUS.APPLIED, SYNC_STATUS.DUPLICATE, SYNC_STATUS.REJECTED]),
    reason: z
      .enum([
        REJECT_REASON.VALIDATION,
        REJECT_REASON.TOTAL_MISMATCH,
        REJECT_REASON.OP_ID_REUSE,
        REJECT_REASON.CONSTRAINT,
        REJECT_REASON.FORBIDDEN,
        REJECT_REASON.INVALID_TRANSITION,
        REJECT_REASON.NOT_FOUND_IN_SHOP,
        REJECT_REASON.ACCOUNT_DISABLED,
        REJECT_REASON.BILL_NO_TAKEN,
        REJECT_REASON.CUSTOMER_NO_TAKEN,
      ])
      .optional(),
    conflicts: z.array(z.string()).optional(),
  })
  .strict();

export type OpResult = z.infer<typeof OpResultSchema>;

export const PushResponseSchema = z
  .object({
    results: z.array(OpResultSchema),
  })
  .strict();

export type PushResponse = z.infer<typeof PushResponseSchema>;

export const PullQuerySchema = z
  .object({
    cursor: z.coerce.number().int().nonnegative().default(0),
    limit: z.coerce
      .number()
      .int()
      .positive()
      .max(LIMITS.MAX_PULL_LIMIT)
      .default(LIMITS.DEFAULT_PULL_LIMIT),
  })
  .strict();

export type PullQuery = z.infer<typeof PullQuerySchema>;

export const PULL_ENTITIES = [
  'product',
  'product_unit',
  'stock_level',
  'stock_movement',
  'movement_review',
  'customer',
  'customer_balance',
  'ledger_entry',
  'sale',
  'sale_item',
  'sale_review',
  'sale_flag',
  'sale_item_cost',
  'product_cost',
  'supplier',
  'purchase',
  'purchase_item',
  'supplier_payment',
  'expense',
  'expense_review',
  'cash_close',
  'audit_log',
  'stock_request',
  'shop_profile',
  'user_directory',
  'attendance_event',
] as const;

export type PullEntity = (typeof PULL_ENTITIES)[number];

export const PullChangeSchema = z
  .object({
    entity: z.enum(PULL_ENTITIES),
    row: z.record(z.any()),
  })
  .strict();

export type PullChange = z.infer<typeof PullChangeSchema>;

export const MeSchema = z
  .object({
    role: z.enum(['OWNER', 'SALESMAN', 'STOREMAN']),
    permissions: PermissionFlagsSchema,
    active: z.boolean(),
    version: z.number().int().nonnegative(),
  })
  .strict();

export type Me = z.infer<typeof MeSchema>;

export const PullResponseSchema = z
  .object({
    changes: z.array(PullChangeSchema),
    nextCursor: z.number().int().nonnegative(),
    hasMore: z.boolean(),
    me: MeSchema.optional(),
  })
  .strict();

export type PullResponse = z.infer<typeof PullResponseSchema>;
