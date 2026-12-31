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
    // 1. Check if stock_level projection exists (used on staff profiles §6.3)
    const stockLevel = await this.driver
      .getFirstAsync<{ stock_milli: number }>(
        `SELECT stock_milli FROM stock_level WHERE product_id = ?;`,
        [productId],
      )
      .catch(() => null);

    if (stockLevel !== null && stockLevel !== undefined) {
      let totalMilli = stockLevel.stock_milli;

      // Add deltas from pending local outbox ops (§6.3)
      const pendingOps = await this.driver
        .getAllAsync<{ payload: string; type: string }>(
          `SELECT type, payload FROM outbox WHERE state = 'PENDING';`,
        )
        .catch(() => []);

      for (const op of pendingOps) {
        try {
          const parsed = JSON.parse(op.payload);
          if (op.type === 'CREATE_SALE' && Array.isArray(parsed.movements)) {
            for (const m of parsed.movements) {
              if (m.product_id === productId) {
                totalMilli += Number(m.delta_milli || 0);
              }
            }
          } else if (op.type === 'ADD_STOCK' && parsed.product_id === productId) {
            totalMilli += Number(parsed.delta_milli || 0);
          }
        } catch {
          // Ignore parse errors
        }
      }

      return totalMilli;
    }

    // 2. Default owner calculation from immutable movement stream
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
