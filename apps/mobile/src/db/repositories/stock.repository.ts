import type { ISqliteDriver } from '../drivers/driver.interface';
import type {
  IStockRepository,
  StockMovementInput,
  StockMovementRow,
} from './interfaces/stock.interface';
import { generateUuid } from '../utils/id-generator';

/**
 * StockRepository
 *
 * Manages append-only stock movement event stream and dynamic stock sums (§4).
 */
export class StockRepository implements IStockRepository {
  constructor(private driver: ISqliteDriver) {}

  async getCurrentStockMilli(productId: string): Promise<number> {
    const row = await this.driver.getFirstAsync<{ stock_milli: number }>(
      `
      SELECT
        CASE
          WHEN sl.product_id IS NOT NULL THEN
            sl.stock_milli + COALESCE(
              SUM(CASE WHEN m.at > sl.updated_at THEN m.delta_milli ELSE 0 END),
              0
            )
          ELSE COALESCE(SUM(m.delta_milli), 0)
        END AS stock_milli
      FROM product p
      LEFT JOIN stock_level sl ON sl.product_id = p.id
      LEFT JOIN stock_movement m ON m.product_id = p.id
        AND NOT EXISTS (
          SELECT 1 FROM movement_review r
          WHERE r.movement_id = m.id AND r.decision = 'REJECTED'
        )
      WHERE p.id = ?
      GROUP BY p.id, sl.product_id, sl.stock_milli, sl.updated_at;
      `,
      [productId],
    );
    return row?.stock_milli ?? 0;
  }

  async recordMovement(movement: StockMovementInput): Promise<string> {
    const id = movement.id ?? generateUuid();
    const timestamp = movement.at ?? Date.now();

    await this.driver.runAsync(
      `
      INSERT INTO stock_movement (
        id, product_id, created_by, delta_milli, reason, ref_id, at,
        entry_unit_id, entry_unit_name, entry_factor_milli, entry_qty_milli
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
      `,
      [
        id,
        movement.product_id,
        movement.created_by,
        movement.delta_milli,
        movement.reason,
        movement.ref_id ?? null,
        timestamp,
        movement.entry_unit_id ?? null,
        movement.entry_unit_name ?? null,
        movement.entry_factor_milli ?? null,
        movement.entry_qty_milli ?? null,
      ],
    );

    return id;
  }

  async getMovementsForProduct(productId: string, limit: number = 50): Promise<StockMovementRow[]> {
    return await this.driver.getAllAsync<StockMovementRow>(
      `
      SELECT * FROM stock_movement
      WHERE product_id = ?
      ORDER BY at DESC
      LIMIT ?;
      `,
      [productId, limit],
    );
  }
}
