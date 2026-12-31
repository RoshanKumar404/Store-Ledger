import type { ISqliteDriver } from '../drivers/driver.interface';
import type {
  IProductRepository,
  ProductInput,
  ProductRow,
  ProductUnitInput,
  ProductWithStock,
} from './interfaces/product.interface';
import type { UnitOption } from '@kirana/shared';
import { toLikeInfix } from '../utils/escape-like';

/**
 * ProductRepository
 *
 * Handles product persistence, search queries with escaped LIKE wildcards,
 * and derived stock aggregation (§4).
 */
export class ProductRepository implements IProductRepository {
  constructor(private driver: ISqliteDriver) {}

  async findById(id: string): Promise<ProductRow | null> {
    return await this.driver.getFirstAsync<ProductRow>(
      `SELECT * FROM product WHERE id = ? AND deleted_at IS NULL;`,
      [id],
    );
  }

  /**
   * Find products with dynamically aggregated stock (§4 derived stock formula)
   * Excludes rejected stock movements.
   */
  async findAllWithStock(
    searchQuery?: string,
    lowStockOnly: boolean = false,
  ): Promise<ProductWithStock[]> {
    let sql = `
      SELECT 
        p.id,
        p.name,
        p.unit,
        p.price_paise,
        p.low_stock_milli,
        p.barcode,
        p.deleted_at,
        CASE
          WHEN sl.product_id IS NOT NULL THEN
            sl.stock_milli + COALESCE(SUM(CASE WHEN m.at > sl.updated_at THEN m.delta_milli ELSE 0 END), 0)
          ELSE
            COALESCE(SUM(m.delta_milli), 0)
        END AS stock_milli
      FROM product p
      LEFT JOIN stock_level sl ON sl.product_id = p.id
      LEFT JOIN stock_movement m ON m.product_id = p.id
        AND NOT EXISTS (
          SELECT 1 FROM movement_review r
          WHERE r.movement_id = m.id AND r.decision = 'REJECTED'
        )
      WHERE p.deleted_at IS NULL
    `;

    const params: unknown[] = [];

    if (searchQuery && searchQuery.trim().length > 0) {
      const cleanTerm = searchQuery.trim();
      const pattern = toLikeInfix(cleanTerm);
      sql += ` AND (p.name LIKE ? ESCAPE '\\' OR p.barcode = ?)`;
      params.push(pattern, cleanTerm);
    }

    sql += ` GROUP BY p.id ORDER BY p.name COLLATE NOCASE ASC;`;

    const rows = await this.driver.getAllAsync<ProductWithStock>(sql, params);
    if (rows.length > 0) {
      const ids = rows.map((r) => r.id);
      const placeholders = ids.map(() => '?').join(',');
      const unitRows = await this.driver
        .getAllAsync<{
          id: string;
          product_id: string;
          name: string;
          factor_milli: number;
          price_paise: number;
          barcode: string | null;
          archived_at: number | null;
        }>(
          `SELECT id, product_id, name, factor_milli, price_paise, barcode, archived_at
           FROM product_unit
           WHERE product_id IN (${placeholders}) AND archived_at IS NULL
           ORDER BY factor_milli ASC;`,
          ids,
        )
        .catch(() => []);

      const unitsByProduct = new Map<string, UnitOption[]>();
      for (const u of unitRows) {
        const list = unitsByProduct.get(u.product_id) ?? [];
        list.push({
          id: u.id,
          name: u.name,
          factorMilli: u.factor_milli,
          pricePaise: u.price_paise,
          barcode: u.barcode,
          archivedAt: u.archived_at,
        });
        unitsByProduct.set(u.product_id, list);
      }
      for (const p of rows) {
        p.units = unitsByProduct.get(p.id) ?? [];
      }
    }
    if (lowStockOnly) {
      return rows.filter((p) => p.stock_milli <= p.low_stock_milli);
    }
    return rows;
  }

  async getUnitsForProduct(productId: string): Promise<UnitOption[]> {
    const unitRows = await this.driver
      .getAllAsync<{
        id: string;
        name: string;
        factor_milli: number;
        price_paise: number;
        barcode: string | null;
        archived_at: number | null;
      }>(
        `SELECT id, name, factor_milli, price_paise, barcode, archived_at
         FROM product_unit
         WHERE product_id = ? AND archived_at IS NULL
         ORDER BY factor_milli ASC;`,
        [productId],
      )
      .catch(() => []);
    return unitRows.map((u) => ({
      id: u.id,
      name: u.name,
      factorMilli: u.factor_milli,
      pricePaise: u.price_paise,
      barcode: u.barcode,
      archivedAt: u.archived_at,
    }));
  }

  async upsertUnit(unit: ProductUnitInput): Promise<void> {
    await this.driver.runAsync(
      `INSERT INTO product_unit (id, product_id, name, factor_milli, price_paise, barcode, archived_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         price_paise = excluded.price_paise,
         barcode = excluded.barcode,
         archived_at = excluded.archived_at;`,
      [
        unit.id,
        unit.product_id,
        unit.name.trim(),
        unit.factor_milli,
        unit.price_paise,
        unit.barcode ?? null,
        unit.archived_at ?? null,
      ],
    );
  }

  async archiveUnit(unitId: string, archivedAt: number = Date.now()): Promise<void> {
    await this.driver.runAsync(
      `UPDATE product_unit SET archived_at = ? WHERE id = ?;`,
      [archivedAt, unitId],
    );
  }

  async upsert(product: ProductInput): Promise<void> {
    await this.driver.runAsync(
      `
      INSERT INTO product (id, name, unit, price_paise, low_stock_milli, barcode, deleted_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        unit = excluded.unit,
        price_paise = excluded.price_paise,
        low_stock_milli = excluded.low_stock_milli,
        barcode = excluded.barcode,
        deleted_at = excluded.deleted_at;
      `,
      [
        product.id,
        product.name.trim(),
        product.unit,
        product.price_paise,
        product.low_stock_milli ?? 0,
        product.barcode ?? null,
        product.deleted_at ?? null,
      ],
    );
  }

  async softDelete(id: string, deletedAt: number = Date.now()): Promise<void> {
    await this.driver.runAsync(`UPDATE product SET deleted_at = ? WHERE id = ?;`, [deletedAt, id]);
  }

  async count(): Promise<number> {
    const row = await this.driver.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) AS count FROM product WHERE deleted_at IS NULL;`,
    );
    return row?.count ?? 0;
  }
}
