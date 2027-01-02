import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import { calculateMovingAverageCost } from '@kirana/shared';
import { AppDatabase } from '../db/database';
import { ProductService } from './product.service';
import { recordLocalSupplierPurchase } from './supplier-purchase.service';

export interface RecordPurchaseDetailsInput {
  productId: string;
  productName: string;
  baseQtyMilli: number;
  qtyDisplay: string;
  purchaseTotalPaise?: number;
  amountPaidPaise?: number;
  paymentMethod?: 'CASH' | 'UPI' | 'BANK' | null;
  invoiceNo?: string | null;
  costAlreadyAdded?: boolean;
  supplierId?: string | null;
  supplierName?: string;
  billImageUri?: string | null;
  stockMovementId?: string | null;
  newSellingPricePaise?: number;
  currentSellingPricePaise?: number;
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
 * Records an owner-entered stock purchase after its stock movement has been recorded.
 */
export async function recordOwnerStockPurchase(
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
  const amountPaidPaise = input.amountPaidPaise ?? 0;
  if (amountPaise <= 0 && (hasBill || hasSupplier || amountPaidPaise > 0)) {
    throw new Error('Enter the purchase total to save supplier, payment, invoice, or bill details');
  }
  if (amountPaidPaise < 0 || amountPaidPaise > amountPaise) {
    throw new Error('Amount paid must be between ₹0 and the purchase total');
  }
  if (amountPaidPaise > 0 && !input.paymentMethod) {
    throw new Error('Choose a payment method for the amount paid');
  }

  if (amountPaise <= 0 || input.baseQtyMilli <= 0) return;

  if (hasSupplier) {
    await db.withExclusiveTransaction((txDb) => recordLocalSupplierPurchase(txDb, {
      productId: input.productId,
      productName: input.productName,
      quantityMilli: input.baseQtyMilli,
      quantityLabel: input.qtyDisplay,
      totalPaise: amountPaise,
      supplierId: input.supplierId,
      supplierName: trimmedSupplier,
      invoiceNo: input.invoiceNo,
      billImageUri: input.billImageUri,
      stockMovementId: input.stockMovementId,
      paidNowPaise: amountPaidPaise,
      paymentMethod: input.paymentMethod,
      at: now,
      costAlreadyAdded: input.costAlreadyAdded,
      enqueuePurchaseSync: true,
      note: `${input.notePrefix ?? 'Stock-In'} · From ${trimmedSupplier || 'Supplier'}`,
    }));
    return;
  }

  // Keep historical cost-only entries usable when no supplier was recorded.
  await db.stockPurchases.create({
    name: input.productName,
    quantity: input.qtyDisplay,
    amount_paise: amountPaise,
    image_uri: input.billImageUri ?? null,
    stock_movement_id: input.stockMovementId ?? null,
    note: input.notePrefix ?? 'Stock-In',
    created_at: now,
  });
  if (!input.costAlreadyAdded) {
    const unitCostPaise = Math.round((amountPaise * 1000) / input.baseQtyMilli);
    const existingCost = await db.driver.getFirstAsync<{ avg_cost_paise: number }>(
      `SELECT avg_cost_paise FROM product_cost WHERE product_id = ?;`,
      [input.productId],
    );
    const currentStock = await db.stock.getCurrentStockMilli(input.productId);
    const newAverage = calculateMovingAverageCost(
      Math.max(0, currentStock - input.baseQtyMilli),
      existingCost?.avg_cost_paise ?? 0,
      input.baseQtyMilli,
      unitCostPaise,
    );
    await db.driver.runAsync(
      `INSERT INTO product_cost (product_id, avg_cost_paise, updated_at)
       VALUES (?, ?, ?) ON CONFLICT(product_id) DO UPDATE SET
         avg_cost_paise = excluded.avg_cost_paise, updated_at = excluded.updated_at;`,
      [input.productId, newAverage, now],
    );
  }
  await db.analytics.markDirtyForTimestamp(['PRODUCT', 'SALES'], now);
}
