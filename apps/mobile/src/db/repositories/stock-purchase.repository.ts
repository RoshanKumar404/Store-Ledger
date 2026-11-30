import type { ISqliteDriver } from '../drivers/driver.interface';
import type {
  CreateStockPurchaseInput,
  IStockPurchaseRepository,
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
    const note = input.note ?? null;

    await this.driver.runAsync(
      `INSERT INTO stock_purchase (id, name, quantity, amount_paise, image_uri, note, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL);`,
      [id, input.name, input.quantity, input.amount_paise, imageUri, note, createdAt, now],
    );

    return {
      id,
      name: input.name,
      quantity: input.quantity,
      amount_paise: input.amount_paise,
      image_uri: imageUri,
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
}
