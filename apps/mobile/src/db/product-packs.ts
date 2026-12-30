import type { AppDatabase } from './database';

export interface ProductPackConfig {
  product_id: string;
  pack_unit: string;
  pack_qty_milli: number;
}

export async function getProductPack(
  db: AppDatabase,
  productId: string,
): Promise<ProductPackConfig | null> {
  try {
    const row = await db.driver.getFirstAsync<ProductPackConfig>(
      `SELECT product_id, pack_unit, pack_qty_milli FROM product_pack WHERE product_id = ?;`,
      [productId],
    );
    return row ?? null;
  } catch {
    return null;
  }
}

export async function getAllProductPacks(
  db: AppDatabase,
): Promise<Record<string, ProductPackConfig>> {
  try {
    const rows = await db.driver.getAllAsync<ProductPackConfig>(
      `SELECT product_id, pack_unit, pack_qty_milli FROM product_pack;`,
    );
    const map: Record<string, ProductPackConfig> = {};
    for (const r of rows) {
      map[r.product_id] = r;
    }
    return map;
  } catch {
    return {};
  }
}

export async function setProductPack(
  db: AppDatabase,
  productId: string,
  packUnit: string | null,
  packQtyMilli: number | null,
): Promise<void> {
  const unit = packUnit?.trim().toLowerCase() ?? '';
  if (!unit || !packQtyMilli || packQtyMilli <= 0) {
    await db.driver
      .runAsync(`DELETE FROM product_pack WHERE product_id = ?;`, [productId])
      .catch(() => {});
    return;
  }
  await db.driver.runAsync(
    `INSERT INTO product_pack (product_id, pack_unit, pack_qty_milli, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(product_id) DO UPDATE SET
       pack_unit = excluded.pack_unit,
       pack_qty_milli = excluded.pack_qty_milli,
       updated_at = excluded.updated_at;`,
    [productId, unit, packQtyMilli, Date.now()],
  );
}
