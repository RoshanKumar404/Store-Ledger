import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import {
  OP_TYPES,
  PurchaseCreatePayloadSchema,
  SupplierCreatePayloadSchema,
  SupplierPaymentPayloadSchema,
  calculateMovingAverageCost,
  type SupplierPaymentMethod,
} from '@kirana/shared';
import { AppDatabase } from '../db/database';
import { generateUuid } from '../db/utils/id-generator';
import { ProductService } from './product.service';

export interface RecordPurchaseDetailsInput {
  productId: string;
  productName: string;
  baseQtyMilli: number;
  qtyDisplay: string;
  purchaseTotalPaise?: number;
  supplierId?: string | null;
  supplierName?: string;
  billImageUri?: string | null;
  newSellingPricePaise?: number;
  currentSellingPricePaise?: number;
  paidAmountPaise?: number;
  paymentMethod?: SupplierPaymentMethod;
  notePrefix?: string;
}

/**
 * Lists active suppliers sorted alphabetically for quick selection in stock-in & approval modals.
 */
export async function listActiveSuppliers(
  db: AppDatabase,
): Promise<Array<{ id: string; name: string }>> {
  return await db.driver
    .getAllAsync<{ id: string; name: string }>(
      `SELECT id, name FROM supplier WHERE deleted_at IS NULL ORDER BY name ASC;`,
    )
    .catch(() => []);
}

/**
 * Launches camera or gallery and persists the selected purchase bill image into app storage.
 */
export async function pickAndPersistBillImage(
  source: 'camera' | 'gallery',
): Promise<string | null> {
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission Required', 'Camera permission is needed to take a bill photo.');
      return null;
    }
    const res = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      quality: 0.75,
    });
    if (res.canceled || !res.assets[0]?.uri) return null;
    return await persistImageUri(res.assets[0].uri);
  }

  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) {
    Alert.alert('Permission Required', 'Gallery permission is needed to pick a bill image.');
    return null;
  }
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 0.75,
  });
  if (res.canceled || !res.assets[0]?.uri) return null;
  return await persistImageUri(res.assets[0].uri);
}

async function persistImageUri(sourceUri: string): Promise<string> {
  try {
    const dir = `${FileSystem.documentDirectory}stock-bills/`;
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
    const ext = sourceUri.split('.').pop()?.split('?')[0] || 'jpg';
    const dest = `${dir}bill_${Date.now()}.${ext}`;
    await FileSystem.copyAsync({ from: sourceUri, to: dest });
    return dest;
  } catch {
    return sourceUri;
  }
}

/**
 * Records owner-only purchase cost, supplier, bill image, and optional selling-price update
 * after a stock-in or approved stock request, and marks analytics rollups dirty.
 */
export async function recordPurchaseDetailsForStockIn(
  db: AppDatabase,
  input: RecordPurchaseDetailsInput,
): Promise<void> {
  const now = Date.now();
  const trimmedSupplier = input.supplierName?.trim() || '';

  // 1. Update product selling price if owner changed it
  if (
    input.newSellingPricePaise !== undefined &&
    input.newSellingPricePaise > 0 &&
    input.newSellingPricePaise !== input.currentSellingPricePaise
  ) {
    const productService = new ProductService(db);
    await productService.updateProduct(input.productId, {
      price_paise: input.newSellingPricePaise,
    });
  }

  const hasCost = input.purchaseTotalPaise !== undefined && input.purchaseTotalPaise > 0;
  const hasBill = !!input.billImageUri;
  const hasSupplier = !!input.supplierId || trimmedSupplier.length > 0;

  if (!hasCost && !hasBill && !hasSupplier) {
    return;
  }

  const amountPaise = input.purchaseTotalPaise ?? 0;

  // 2. Save owner-only stock_purchase entry (supports bill photo even if cost is 0 by storing >= 1 or skipping CHECK > 0)
  if (amountPaise > 0) {
    await db.stockPurchases.create({
      name: input.productName,
      quantity: input.qtyDisplay,
      amount_paise: amountPaise,
      image_uri: input.billImageUri ?? null,
      note: trimmedSupplier
        ? `${input.notePrefix ?? 'Stock-In'} · From ${trimmedSupplier}`
        : (input.notePrefix ?? 'Stock-In'),
      created_at: now,
    });
  }

  // 3. Update moving-average product_cost locally for profit & margin analytics
  if (amountPaise > 0 && input.baseQtyMilli > 0) {
    const unitCostPaise = Math.round((amountPaise * 1000) / input.baseQtyMilli);
    const existingCost = await db.driver
      .getFirstAsync<{ avg_cost_paise: number }>(
        `SELECT avg_cost_paise FROM product_cost WHERE product_id = ?;`,
        [input.productId],
      )
      .catch(() => null);
    const currentStock = await db.stock.getCurrentStockMilli(input.productId).catch(() => input.baseQtyMilli);
    const stockBefore = Math.max(0, currentStock - input.baseQtyMilli);
    const newAvgCost = calculateMovingAverageCost(
      stockBefore,
      existingCost?.avg_cost_paise ?? 0,
      input.baseQtyMilli,
      unitCostPaise,
    );

    await db.driver
      .runAsync(
        `INSERT INTO product_cost (product_id, last_cost_paise, avg_cost_paise, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(product_id) DO UPDATE SET
           last_cost_paise = excluded.last_cost_paise,
           avg_cost_paise = excluded.avg_cost_paise,
           updated_at = excluded.updated_at;`,
        [input.productId, unitCostPaise, newAvgCost, now],
      )
      .catch(() => {});
  }

  // 4. Map to supplier + purchase + purchase_item for Supplier Analytics
  if (hasSupplier) {
    let resolvedSupplierId = input.supplierId ?? null;
    if (!resolvedSupplierId && trimmedSupplier) {
      const existingSup = await db.driver
        .getFirstAsync<{ id: string }>(
          `SELECT id FROM supplier WHERE LOWER(name) = LOWER(?) AND deleted_at IS NULL;`,
          [trimmedSupplier],
        )
        .catch(() => null);
      if (existingSup) {
        resolvedSupplierId = existingSup.id;
      } else {
        resolvedSupplierId = generateUuid();
        const supPayload = SupplierCreatePayloadSchema.parse({
          id: resolvedSupplierId,
          name: trimmedSupplier,
          phone: null,
        });
        await db.driver.runAsync(
          `INSERT INTO supplier (id, name, phone, address, balance_paise, created_at, deleted_at)
           VALUES (?, ?, NULL, NULL, 0, ?, NULL);`,
          [supPayload.id, supPayload.name, now],
        );
        await db.outbox.enqueue({
          op_id: generateUuid(),
          type: OP_TYPES.SUPPLIER_CREATE,
          payload: supPayload,
        });
      }
    }

    if (resolvedSupplierId && amountPaise > 0 && input.baseQtyMilli > 0) {
      const purchaseId = generateUuid();
      const purchaseItemId = generateUuid();
      const unitCostPaise = Math.round((amountPaise * 1000) / input.baseQtyMilli);

      const purchasePayload = PurchaseCreatePayloadSchema.parse({
        id: purchaseId,
        supplier_id: resolvedSupplierId,
        total_paise: amountPaise,
        bought_at: now,
        skip_stock_movement: true,
        items: [
          {
            id: purchaseItemId,
            product_id: input.productId,
            qty_milli: input.baseQtyMilli,
            unit_cost_paise: unitCostPaise,
          },
        ],
      });

      await db.driver
        .runAsync(
          `INSERT INTO purchase (id, supplier_id, total_paise, invoice_no, purchased_at)
           VALUES (?, ?, ?, NULL, ?);`,
          [purchaseId, resolvedSupplierId, amountPaise, now],
        )
        .catch(() => {});
      await db.driver
        .runAsync(
          `INSERT INTO purchase_item (id, purchase_id, product_id, qty_milli, unit_cost_paise, line_total_paise)
           VALUES (?, ?, ?, ?, ?, ?);`,
          [purchaseItemId, purchaseId, input.productId, input.baseQtyMilli, unitCostPaise, amountPaise],
        )
        .catch(() => {});
      await db.outbox.enqueue({
        op_id: generateUuid(),
        type: OP_TYPES.PURCHASE_CREATE,
        payload: purchasePayload,
      });

      const paidPaise = Math.min(
        amountPaise,
        Math.max(0, input.paidAmountPaise ?? amountPaise),
      );
      if (paidPaise > 0) {
        const paymentId = generateUuid();
        const method: SupplierPaymentMethod = input.paymentMethod ?? 'CASH';
        const payPayload = SupplierPaymentPayloadSchema.parse({
          id: paymentId,
          supplier_id: resolvedSupplierId,
          purchase_id: purchaseId,
          amount_paise: paidPaise,
          method,
          paid_at: now,
        });
        await db.driver
          .runAsync(
            `INSERT INTO supplier_payment (id, supplier_id, amount_paise, payment_mode, paid_at, note)
             VALUES (?, ?, ?, ?, ?, ?);`,
            [paymentId, resolvedSupplierId, paidPaise, method, now, input.notePrefix ?? 'Stock-In'],
          )
          .catch(() => {});
        await db.outbox.enqueue({
          op_id: generateUuid(),
          type: OP_TYPES.SUPPLIER_PAYMENT,
          payload: payPayload,
        });
      }
    }
  }

  // 5. Mark analytics rollups dirty for today
  await db.analytics.markDirtyForTimestamp(['SUPPLIER', 'PRODUCT', 'SALES'], now).catch(() => {});
}
