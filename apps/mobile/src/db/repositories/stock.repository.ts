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
      SELECT COALESCE(SUM(m.delta_milli), 0) AS stock_milli
      FROM stock_movement m
      WHERE m.product_id = ?
        AND NOT EXISTS (
          SELECT 1 FROM movement_review r
          WHERE r.movement_id = m.id AND r.decision = 'REJECTED'
        );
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
      INSERT INTO stock_movement (id, product_id, created_by, delta_milli, reason, ref_id, at)
      VALUES (?, ?, ?, ?, ?, ?, ?);
      `,
      [
        id,
        movement.product_id,
        movement.created_by,
        movement.delta_milli,
        movement.reason,
        movement.ref_id ?? null,
        timestamp,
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
