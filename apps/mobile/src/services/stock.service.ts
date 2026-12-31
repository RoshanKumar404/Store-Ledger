import { AppDatabase } from '../db/database';
import { generateUuid } from '../db/utils/id-generator';
import {
  AddStockPayloadSchema,
  StockCountPayloadSchema,
  type AddStockPayload,
  type StockCountPayload,
} from '@kirana/shared';
import type { StockMovementRow } from '../db/repositories/interfaces/stock.interface';

export interface AddStockEntryMeta {
  unitId: string | null;
  unitName: string;
  factorMilli: number;
  qtyMilli: number;
}

export interface AddStockInput {
  productId: string;
  deltaMilli: number;
  reason?: 'PURCHASE' | 'ADJUSTMENT';
  createdBy?: string;
  at?: number;
  entry?: AddStockEntryMeta;
}

export interface StockCountInput {
  productId: string;
  countedMilli: number;
}

export interface AddStockResult {
  movementId: string;
  opId: string;
  newStockMilli: number;
}

export interface StockCountResult {
  opId: string;
  countedMilli: number;
}

/**
 * StockService
 *
 * Coordinates stock replenishment (Stock-In), physical inventory audits (Stock-Count),
 * and derived inventory balance resolution (§4, §FE-08).
 *
 * Critical Invariants:
 * 1. Stock-In records a positive stock_movement and enqueues ADD_STOCK atomically.
 * 2. Physical Stock Count enqueues STOCK_COUNT with countedMilli and NEVER writes a client-computed delta.
 * 3. Derived stock is calculated dynamically excluding rejected reviews.
 */
export class StockService {
  constructor(private db: AppDatabase) {}

  /**
   * Records stock-in (purchase or positive inventory adjustment) atomically.
   */
  async addStock(input: AddStockInput): Promise<AddStockResult> {
    if (!input.deltaMilli || input.deltaMilli <= 0) {
      throw new Error('Stock quantity must be greater than zero');
    }

    const movementId = generateUuid();
    const opId = generateUuid();
    const movementAt = input.at ?? Date.now();
    const createdBy = input.createdBy || 'owner';
    const reason = input.reason ?? 'PURCHASE';

    // 1. Validate payload against shared contract schema
    const payload: AddStockPayload = AddStockPayloadSchema.parse({
      id: movementId,
      product_id: input.productId,
      delta_milli: input.deltaMilli,
      reason,
      at: movementAt,
      ...(input.entry
        ? {
            entry_unit_id: input.entry.unitId,
            entry_unit_name: input.entry.unitName,
            entry_factor_milli: input.entry.factorMilli,
            entry_qty_milli: input.entry.qtyMilli,
          }
        : {}),
    });

    // 2. Commit stock_movement and ADD_STOCK outbox op atomically
    await this.db.withExclusiveTransaction(async (txDb) => {
      await txDb.stock.recordMovement({
        id: payload.id,
        product_id: payload.product_id,
        created_by: createdBy,
        delta_milli: payload.delta_milli,
        reason: payload.reason,
        at: payload.at,
        entry_unit_id: input.entry?.unitId ?? null,
        entry_unit_name: input.entry?.unitName ?? null,
        entry_factor_milli: input.entry?.factorMilli ?? null,
        entry_qty_milli: input.entry?.qtyMilli ?? null,
      });

      await txDb.outbox.enqueue({
        op_id: opId,
        type: 'ADD_STOCK',
        payload,
      });
    });

    const newStockMilli = await this.db.stock.getCurrentStockMilli(input.productId);

    return {
      movementId,
      opId,
      newStockMilli,
    };
  }

  /**
   * Enqueues physical stock count audit (STOCK_COUNT) op.
   *
   * Invariant (§6.2, §FE-08):
   * A count entry NEVER writes a client-computed delta.
   * The server calculates delta = countedMilli - serverSum when applying the op.
   */
  async recordStockCount(input: StockCountInput): Promise<StockCountResult> {
    if (input.countedMilli === undefined || input.countedMilli < 0) {
      throw new Error('Counted stock quantity cannot be negative');
    }

    const opId = generateUuid();

    // 1. Validate payload against shared contract schema
    const payload: StockCountPayload = StockCountPayloadSchema.parse({
      productId: input.productId,
      countedMilli: input.countedMilli,
    });

    // 2. Commit outbox enqueue atomically
    await this.db.withExclusiveTransaction(async (txDb) => {
      await txDb.outbox.enqueue({
        op_id: opId,
        type: 'STOCK_COUNT',
        payload,
      });
    });

    return {
      opId,
      countedMilli: input.countedMilli,
    };
  }

  /**
   * Resolves current derived stock for a given product.
   */
  async getCurrentStock(productId: string): Promise<number> {
    return await this.db.stock.getCurrentStockMilli(productId);
  }

  /**
   * Retrieves append-only movement history for a product.
   */
  async getStockHistory(productId: string, limit: number = 50): Promise<StockMovementRow[]> {
    return await this.db.stock.getMovementsForProduct(productId, limit);
  }
}
