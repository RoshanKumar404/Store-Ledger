import type { ISqliteDriver } from '../drivers/driver.interface';
import type {
  CreateStockPurchaseInput,
  IStockPurchaseRepository,
  PurchasedItemDetail,
  StockPurchaseRecord,
  UpdateStockPurchaseInput,
} from './interfaces/stock-purchase.interface';
import { generateUuid } from '../utils/id-generator';

export class StockPurchaseRepository implements IStockPurchaseRepository {
  constructor(private driver: ISqliteDriver) {}

  async create(input: CreateStockPurchaseInput): Promise<StockPurchaseRecord> {
    const id = generateUuid();
    const now = Date.now();
    const createdAt = input.created_at ?? now;
    const imageUri = input.image_uri ?? null;
    const stockMovementId = input.stock_movement_id ?? null;
    const note = input.note ?? null;

    await this.driver.runAsync(
      `INSERT INTO stock_purchase (id, name, quantity, amount_paise, image_uri, note, created_at, updated_at, deleted_at, stock_movement_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?);`,
      [id, input.name, input.quantity, input.amount_paise, imageUri, note, createdAt, now, stockMovementId],
    );

    return {
      id,
      name: input.name,
      quantity: input.quantity,
      amount_paise: input.amount_paise,
      image_uri: imageUri,
      stock_movement_id: stockMovementId,
      note,
      created_at: createdAt,
      updated_at: now,
      deleted_at: null,
    };
  }

  async update(id: string, input: UpdateStockPurchaseInput): Promise<StockPurchaseRecord | null> {
    const existing = await this.findById(id);
    if (!existing) return null;

    const name = input.name ?? existing.name;
    const quantity = input.quantity ?? existing.quantity;
    const amountPaise = input.amount_paise ?? existing.amount_paise;
    const imageUri = input.image_uri !== undefined ? input.image_uri : existing.image_uri;
    const note = input.note !== undefined ? input.note : existing.note;
    const now = Date.now();

    await this.driver.runAsync(
      `UPDATE stock_purchase
       SET name = ?, quantity = ?, amount_paise = ?, image_uri = ?, note = ?, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL;`,
      [name, quantity, amountPaise, imageUri, note, now, id],
    );

    return {
      ...existing,
      name,
      quantity,
      amount_paise: amountPaise,
      image_uri: imageUri,
      note,
      updated_at: now,
    };
  }

  async delete(id: string): Promise<boolean> {
    const now = Date.now();
    const result = await this.driver.runAsync(
      `UPDATE stock_purchase SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL;`,
      [now, now, id],
    );
    return result.changes > 0;
  }

  async findById(id: string): Promise<StockPurchaseRecord | null> {
    return await this.driver.getFirstAsync<StockPurchaseRecord>(
      `SELECT * FROM stock_purchase WHERE id = ? AND deleted_at IS NULL;`,
      [id],
    );
  }

  async list(options?: {
    limit?: number;
    offset?: number;
    startDate?: number;
    endDate?: number;
  }): Promise<StockPurchaseRecord[]> {
    let sql = `SELECT * FROM stock_purchase WHERE deleted_at IS NULL`;
    const params: unknown[] = [];

    if (options?.startDate !== undefined) {
      sql += ` AND created_at >= ?`;
      params.push(options.startDate);
    }
    if (options?.endDate !== undefined) {
      sql += ` AND created_at <= ?`;
      params.push(options.endDate);
    }

    sql += ` ORDER BY created_at DESC`;

    if (options?.limit !== undefined) {
      sql += ` LIMIT ?`;
      params.push(options.limit);
      if (options?.offset !== undefined) {
        sql += ` OFFSET ?`;
        params.push(options.offset);
      }
    }

    return await this.driver.getAllAsync<StockPurchaseRecord>(sql, params);
  }

  async getTotalPurchasesPaise(startDate: number, endDate: number): Promise<number> {
    const row = await this.driver.getFirstAsync<{ total: number | null }>(
      `SELECT SUM(amount_paise) as total FROM stock_purchase WHERE deleted_at IS NULL AND created_at >= ? AND created_at <= ?;`,
      [startDate, endDate],
    );
    return row?.total ?? 0;
  }

  async getPurchaseStatsBetween(
    startDate: number,
    endDate: number,
  ): Promise<{ items_count: number; total_paise: number }> {
    const [spRow, smRow] = await Promise.all([
      this.driver.getFirstAsync<{ cnt: number | null; total: number | null }>(
        `SELECT COUNT(*) as cnt, COALESCE(SUM(amount_paise), 0) as total
         FROM stock_purchase
         WHERE deleted_at IS NULL AND created_at >= ? AND created_at <= ?;`,
        [startDate, endDate],
      ),
      this.driver.getFirstAsync<{ cnt: number | null }>(
        `SELECT COUNT(*) as cnt
         FROM stock_movement
         WHERE reason = 'PURCHASE' AND delta_milli > 0 AND at >= ? AND at <= ?
           AND NOT EXISTS (
             SELECT 1 FROM stock_purchase sp
             WHERE sp.stock_movement_id = stock_movement.id AND sp.deleted_at IS NULL
           );`,
        [startDate, endDate],
      ),
    ]);
    return {
      items_count: (spRow?.cnt ?? 0) + (smRow?.cnt ?? 0),
      total_paise: spRow?.total ?? 0,
    };
  }

  async listPurchasedItemsBetween(startDate: number, endDate: number): Promise<PurchasedItemDetail[]> {
    const [spRows, smRows] = await Promise.all([
      this.driver.getAllAsync<{
        id: string;
        name: string;
        quantity: string;
        amount_paise: number;
        created_at: number;
      }>(
        `SELECT id, name, quantity, amount_paise, created_at
         FROM stock_purchase
         WHERE deleted_at IS NULL AND created_at >= ? AND created_at <= ?
         ORDER BY created_at DESC;`,
        [startDate, endDate],
      ),
      this.driver.getAllAsync<{
        id: string;
        name: string | null;
        unit: string | null;
        delta_milli: number;
        at: number;
      }>(
        `SELECT sm.id, p.name, p.unit, sm.delta_milli, sm.at
         FROM stock_movement sm
         LEFT JOIN product p ON p.id = sm.product_id
         WHERE sm.reason = 'PURCHASE' AND sm.delta_milli > 0 AND sm.at >= ? AND sm.at <= ?
           AND NOT EXISTS (
             SELECT 1 FROM stock_purchase sp
             WHERE sp.stock_movement_id = sm.id AND sp.deleted_at IS NULL
           )
         ORDER BY sm.at DESC;`,
        [startDate, endDate],
      ),
    ]);

    const items: PurchasedItemDetail[] = [
      ...spRows.map((r) => ({
        id: r.id,
        name: r.name,
        quantity: r.quantity,
        amount_paise: r.amount_paise,
        at: r.created_at,
      })),
      ...smRows.map((r) => ({
        id: r.id,
        name: r.name || 'Stock-In Item',
        quantity: `${(r.delta_milli / 1000).toFixed(r.unit === 'pc' ? 0 : 2)} ${r.unit || 'unit'}`,
        amount_paise: 0,
        at: r.at,
      })),
    ];

    return items.sort((a, b) => b.at - a.at);
  }
}
