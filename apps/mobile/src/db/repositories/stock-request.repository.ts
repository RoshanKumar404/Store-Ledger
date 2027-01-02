import type { ISqliteDriver } from '../drivers/driver.interface';
import type {
  CreateStockRequestInput,
  DecideStockRequestInput,
  IStockRequestRepository,
  StockRequestRow,
} from './interfaces/stock-request.interface';
import type { StockRequestStatus } from '@kirana/shared';
import { generateUuid } from '../utils/id-generator';

export class StockRequestRepository implements IStockRequestRepository {
  constructor(private driver: ISqliteDriver) {}

  async create(input: CreateStockRequestInput): Promise<StockRequestRow> {
    const id = input.id ?? generateUuid();
    const requestedAt = input.requestedAt ?? Date.now();

    await this.driver.runAsync(
      `
      INSERT INTO stock_request (
        id, product_id, product_name, product_unit,
        requested_by, requested_by_name, delta_milli,
        reason, note, status, requested_at,
        entry_unit_id, entry_unit_name, entry_factor_milli, entry_qty_milli
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?);
      `,
      [
        id,
        input.productId,
        input.productName ?? null,
        input.productUnit ?? null,
        input.requestedBy,
        input.requestedByName ?? null,
        input.deltaMilli,
        input.reason,
        input.note ?? null,
        requestedAt,
        input.entryUnitId ?? null,
        input.entryUnitName ?? null,
        input.entryFactorMilli ?? null,
        input.entryQtyMilli ?? null,
      ],
    );

    return {
      id,
      product_id: input.productId,
      product_name: input.productName ?? null,
      product_unit: input.productUnit ?? null,
      requested_by: input.requestedBy,
      requested_by_name: input.requestedByName ?? null,
      delta_milli: input.deltaMilli,
      reason: input.reason,
      note: input.note ?? null,
      status: 'PENDING',
      reviewed_by: null,
      reviewed_at: null,
      review_note: null,
      requested_at: requestedAt,
      entry_unit_id: input.entryUnitId ?? null,
      entry_unit_name: input.entryUnitName ?? null,
      entry_factor_milli: input.entryFactorMilli ?? null,
      entry_qty_milli: input.entryQtyMilli ?? null,
    };
  }

  async list(status?: StockRequestStatus, limit: number = 100): Promise<StockRequestRow[]> {
    if (status) {
      return await this.driver.getAllAsync<StockRequestRow>(
        `
        SELECT sr.*,
               COALESCE(sr.product_name, p.name) AS product_name,
               COALESCE(sr.product_unit, p.unit) AS product_unit
        FROM stock_request sr
        LEFT JOIN product p ON p.id = sr.product_id
        WHERE sr.status = ?
        ORDER BY sr.requested_at DESC
        LIMIT ?;
        `,
        [status, limit],
      );
    }

    return await this.driver.getAllAsync<StockRequestRow>(
      `
      SELECT sr.*,
             COALESCE(sr.product_name, p.name) AS product_name,
             COALESCE(sr.product_unit, p.unit) AS product_unit
      FROM stock_request sr
      LEFT JOIN product p ON p.id = sr.product_id
      ORDER BY
        CASE sr.status WHEN 'PENDING' THEN 0 ELSE 1 END,
        sr.requested_at DESC
      LIMIT ?;
      `,
      [limit],
    );
  }

  async listByUser(userId: string, limit: number = 50): Promise<StockRequestRow[]> {
    return await this.driver.getAllAsync<StockRequestRow>(
      `
      SELECT sr.*,
             COALESCE(sr.product_name, p.name) AS product_name,
             COALESCE(sr.product_unit, p.unit) AS product_unit
      FROM stock_request sr
      LEFT JOIN product p ON p.id = sr.product_id
      WHERE sr.requested_by = ?
      ORDER BY sr.requested_at DESC
      LIMIT ?;
      `,
      [userId, limit],
    );
  }

  async countPending(): Promise<number> {
    const row = await this.driver.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) AS count FROM stock_request WHERE status = 'PENDING';`,
    );
    return row?.count ?? 0;
  }

  async markDecided(input: DecideStockRequestInput): Promise<void> {
    const reviewedAt = input.reviewedAt ?? Date.now();
    await this.driver.runAsync(
      `
      UPDATE stock_request
      SET status = ?,
          reviewed_by = ?,
          reviewed_at = ?,
          review_note = ?,
          delta_milli = COALESCE(?, delta_milli)
      WHERE id = ?;
      `,
      [input.decision, input.reviewedBy, reviewedAt, input.reviewNote ?? null, input.approvedDeltaMilli ?? null, input.requestId],
    );
  }

  async upsertFromServer(row: Partial<StockRequestRow> & { id: string }): Promise<void> {
    await this.driver.runAsync(
      `
      INSERT INTO stock_request (
        id, product_id, product_name, product_unit,
        requested_by, requested_by_name, delta_milli,
        reason, note, status, reviewed_by, reviewed_at, review_note, requested_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        delta_milli = excluded.delta_milli,
        status = excluded.status,
        reviewed_by = excluded.reviewed_by,
        reviewed_at = excluded.reviewed_at,
        review_note = excluded.review_note,
        product_name = COALESCE(excluded.product_name, stock_request.product_name),
        product_unit = COALESCE(excluded.product_unit, stock_request.product_unit),
        requested_by_name = COALESCE(excluded.requested_by_name, stock_request.requested_by_name);
      `,
      [
        row.id,
        row.product_id ?? '',
        row.product_name ?? null,
        row.product_unit ?? null,
        row.requested_by ?? '',
        row.requested_by_name ?? null,
        row.delta_milli ?? 0,
        row.reason ?? 'ADJUSTMENT',
        row.note ?? null,
        row.status ?? 'PENDING',
        row.reviewed_by ?? null,
        row.reviewed_at ?? null,
        row.review_note ?? null,
        row.requested_at ?? Date.now(),
      ],
    );
  }
}
