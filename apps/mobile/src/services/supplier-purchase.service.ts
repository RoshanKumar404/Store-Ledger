import {
  OP_TYPES,
  PurchaseCreatePayloadSchema,
  SupplierCreatePayloadSchema,
  calculateMovingAverageCost,
} from '@kirana/shared';
import type { AppDatabase } from '../db/database';
import { generateUuid } from '../db/utils/id-generator';

export interface RecordLocalSupplierPurchaseInput {
  productId: string;
  productName: string;
  quantityMilli: number;
  quantityLabel: string;
  totalPaise: number;
  supplierId?: string | null;
  supplierName?: string;
  invoiceNo?: string | null;
  billImageUri?: string | null;
  stockMovementId?: string | null;
  paidNowPaise?: number;
  paymentMethod?: 'CASH' | 'UPI' | 'BANK' | null;
  at: number;
  costAlreadyAdded?: boolean;
  note?: string;
  enqueuePurchaseSync: boolean;
}

export interface RecordedLocalSupplierPurchase {
  id: string;
  supplierId: string;
  totalPaise: number;
  unitCostPaise: number;
  paidNowPaise: number;
  paymentId: string | null;
}

/** Records the local accounting side of an already received stock purchase. */
export async function recordLocalSupplierPurchase(
  db: AppDatabase,
  input: RecordLocalSupplierPurchaseInput,
): Promise<RecordedLocalSupplierPurchase> {
  if (!Number.isSafeInteger(input.totalPaise) || input.totalPaise <= 0) {
    throw new Error('Purchase total must be greater than zero');
  }
  if (!Number.isSafeInteger(input.quantityMilli) || input.quantityMilli <= 0) {
    throw new Error('Purchase quantity must be greater than zero');
  }

  const paidNowPaise = input.paidNowPaise ?? 0;
  if (!Number.isSafeInteger(paidNowPaise) || paidNowPaise < 0 || paidNowPaise > input.totalPaise) {
    throw new Error('Amount paid must be between ₹0 and the purchase total');
  }
  if (paidNowPaise > 0 && !input.paymentMethod) {
    throw new Error('Choose a payment method for the amount paid');
  }

  let supplierId = input.supplierId ?? null;
  const supplierName = input.supplierName?.trim() ?? '';
  if (!supplierId && supplierName) {
    const existing = await db.driver.getFirstAsync<{ id: string }>(
      `SELECT id FROM supplier WHERE LOWER(name) = LOWER(?) AND deleted_at IS NULL;`,
      [supplierName],
    );
    supplierId = existing?.id ?? generateUuid();
    if (!existing) {
      const payload = SupplierCreatePayloadSchema.parse({ id: supplierId, name: supplierName, phone: null });
      await db.driver.runAsync(
        `INSERT INTO supplier (id, name, phone, address, balance_paise, created_at, deleted_at)
         VALUES (?, ?, NULL, NULL, 0, ?, NULL);`,
        [payload.id, payload.name, input.at],
      );
      await db.outbox.enqueue({ op_id: generateUuid(), type: OP_TYPES.SUPPLIER_CREATE, payload });
    }
  }
  if (!supplierId) throw new Error('Select or enter a supplier to record this purchase');

  const id = generateUuid();
  const purchaseItemId = generateUuid();
  const paymentId = paidNowPaise > 0 ? generateUuid() : null;
  const unitCostPaise = Math.round((input.totalPaise * 1000) / input.quantityMilli);

  await db.stockPurchases.create({
    name: input.productName,
    quantity: input.quantityLabel,
    amount_paise: input.totalPaise,
    image_uri: input.billImageUri ?? null,
    stock_movement_id: input.stockMovementId ?? null,
    note: input.note ?? `Stock purchase · ${supplierName || 'Supplier'}`,
    created_at: input.at,
  });
  await db.driver.runAsync(
    `INSERT INTO purchase (id, supplier_id, total_paise, invoice_no, purchased_at, bill_image_uri)
     VALUES (?, ?, ?, ?, ?, ?);`,
    [id, supplierId, input.totalPaise, input.invoiceNo?.trim() || null, input.at, input.billImageUri ?? null],
  );
  await db.driver.runAsync(
    `INSERT INTO purchase_item (id, purchase_id, product_id, qty_milli, unit_cost_paise, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?);`,
    [purchaseItemId, id, input.productId, input.quantityMilli, unitCostPaise, input.totalPaise],
  );
  if (paymentId && input.paymentMethod) {
    await db.driver.runAsync(
      `INSERT INTO supplier_payment (id, supplier_id, purchase_id, amount_paise, payment_mode, paid_at, note)
       VALUES (?, ?, ?, ?, ?, ?, NULL);`,
      [paymentId, supplierId, id, paidNowPaise, input.paymentMethod, input.at],
    );
  }

  if (!input.costAlreadyAdded) {
    const previousCost = await db.driver.getFirstAsync<{ avg_cost_paise: number }>(
      `SELECT avg_cost_paise FROM product_cost WHERE product_id = ?;`,
      [input.productId],
    );
    const currentStock = await db.stock.getCurrentStockMilli(input.productId);
    const nextAverage = calculateMovingAverageCost(
      Math.max(0, currentStock - input.quantityMilli),
      previousCost?.avg_cost_paise ?? 0,
      input.quantityMilli,
      unitCostPaise,
    );
    await db.driver.runAsync(
      `INSERT INTO product_cost (product_id, avg_cost_paise, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(product_id) DO UPDATE SET avg_cost_paise = excluded.avg_cost_paise,
         updated_at = excluded.updated_at;`,
      [input.productId, nextAverage, input.at],
    );
  }

  if (input.enqueuePurchaseSync) {
    const payload = PurchaseCreatePayloadSchema.parse({
      id,
      supplier_id: supplierId,
      total_paise: input.totalPaise,
      bought_at: input.at,
      invoice_no: input.invoiceNo?.trim() || null,
      stock_already_added: true,
      cost_already_added: input.costAlreadyAdded ?? false,
      paid_now_paise: paidNowPaise,
      payment_id: paymentId,
      payment_method: paymentId ? input.paymentMethod : null,
      items: [{ id: purchaseItemId, product_id: input.productId, qty_milli: input.quantityMilli, unit_cost_paise: unitCostPaise }],
    });
    await db.outbox.enqueue({ op_id: generateUuid(), type: OP_TYPES.PURCHASE_CREATE, payload });
  }

  await db.analytics.markDirtyForTimestamp(['SUPPLIER', 'PRODUCT'], input.at);
  return { id, supplierId, totalPaise: input.totalPaise, unitCostPaise, paidNowPaise, paymentId };
}
