import type { ISqliteDriver } from '../drivers/driver.interface';
import type {
  CreateExpenseInput,
  ExpenseRecord,
  IExpenseRepository,
  UpdateExpenseInput,
} from './interfaces/expense.interface';
import { generateUuid } from '../utils/id-generator';

const SERVER_EXPENSE_CATEGORIES = new Set([
  'RENT',
  'POWER',
  'TRANSPORT',
  'SALARY',
  'REPAIR',
  'TEA_SNACKS',
  'OTHER',
]);

export function normalizeExpenseCategoryForSync(category: string): string {
  switch (category) {
    case 'STAFF_SALARY':
      return 'SALARY';
    case 'ELECTRICITY':
      return 'POWER';
    case 'TEA_FOOD':
      return 'TEA_SNACKS';
    case 'GODOWN':
      return 'OTHER';
    default:
      return SERVER_EXPENSE_CATEGORIES.has(category) ? category : 'OTHER';
  }
}

export class ExpenseRepository implements IExpenseRepository {
  constructor(private driver: ISqliteDriver) {}

  async create(input: CreateExpenseInput): Promise<ExpenseRecord> {
    const id = generateUuid();
    const opId = generateUuid();
    const now = Date.now();
    const createdAt = input.created_at ?? now;
    const paymentMode = input.payment_mode ?? 'CASH';
    const note = input.note ?? null;

    await this.driver.withExclusiveTransaction(async (tx) => {
      await tx.runAsync(
        `INSERT INTO expense (id, category, title, amount_paise, payment_mode, note, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL);`,
        [id, input.category, input.title, input.amount_paise, paymentMode, note, createdAt, now],
      );

      const payload = {
        id,
        category: normalizeExpenseCategoryForSync(input.category),
        amount_paise: input.amount_paise,
        paid_from: paymentMode === 'CASH' ? 'TILL' : 'OWNER',
        note,
        spent_at: createdAt,
      };

      await tx.runAsync(
        `INSERT INTO outbox (op_id, type, payload, state, attempts, next_retry_at)
         VALUES (?, 'EXPENSE_CREATE', ?, 'PENDING', 0, 0);`,
        [opId, JSON.stringify(payload)],
      );
    });

    return {
      id,
      category: input.category,
      title: input.title,
      amount_paise: input.amount_paise,
      payment_mode: paymentMode,
      note,
      created_at: createdAt,
      updated_at: now,
      deleted_at: null,
    };
  }

  async update(id: string, input: UpdateExpenseInput): Promise<ExpenseRecord | null> {
    const existing = await this.findById(id);
    if (!existing) return null;

    const category = input.category ?? existing.category;
    const title = input.title ?? existing.title;
    const amountPaise = input.amount_paise ?? existing.amount_paise;
    const paymentMode = input.payment_mode ?? existing.payment_mode;
    const note = input.note !== undefined ? input.note : existing.note;
    const now = Date.now();

    await this.driver.runAsync(
      `UPDATE expense
       SET category = ?, title = ?, amount_paise = ?, payment_mode = ?, note = ?, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL;`,
      [category, title, amountPaise, paymentMode, note, now, id],
    );

    return {
      ...existing,
      category,
      title,
      amount_paise: amountPaise,
      payment_mode: paymentMode,
      note,
      updated_at: now,
    };
  }

  async delete(id: string): Promise<boolean> {
    const now = Date.now();
    const result = await this.driver.runAsync(
      `UPDATE expense SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL;`,
      [now, now, id],
    );
    return result.changes > 0;
  }

  async findById(id: string): Promise<ExpenseRecord | null> {
    return await this.driver.getFirstAsync<ExpenseRecord>(
      `SELECT * FROM expense WHERE id = ? AND deleted_at IS NULL;`,
      [id],
    );
  }

  async list(options?: {
    limit?: number;
    offset?: number;
    startDate?: number;
    endDate?: number;
  }): Promise<ExpenseRecord[]> {
    let sql = `SELECT * FROM expense WHERE deleted_at IS NULL`;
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

    return await this.driver.getAllAsync<ExpenseRecord>(sql, params);
  }

  async getPendingReviews(limit = 30): Promise<ExpenseRecord[]> {
    return await this.driver.getAllAsync<ExpenseRecord>(
      `SELECT e.*
       FROM expense e
       LEFT JOIN expense_review er ON er.expense_id = e.id
       WHERE e.deleted_at IS NULL AND er.expense_id IS NULL
       ORDER BY e.created_at DESC
       LIMIT ?;`,
      [limit],
    );
  }

  async reviewExpense(
    expenseId: string,
    decision: 'APPROVED' | 'REJECTED',
    reviewerId: string,
    note?: string,
  ): Promise<void> {
    const now = Date.now();
    const opId = generateUuid();
    await this.driver.withExclusiveTransaction(async (tx) => {
      await tx.runAsync(
        `INSERT INTO expense_review (expense_id, decision, reviewed_by, reviewed_at, note)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(expense_id) DO UPDATE SET
           decision = excluded.decision,
           reviewed_by = excluded.reviewed_by,
           reviewed_at = excluded.reviewed_at,
           note = excluded.note;`,
        [expenseId, decision, reviewerId, now, note ?? null],
      );

      if (decision === 'REJECTED') {
        await tx.runAsync(
          `UPDATE expense SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL;`,
          [now, now, expenseId],
        );
      }

      await tx.runAsync(
        `INSERT INTO outbox (op_id, type, payload, state, attempts, next_retry_at)
         VALUES (?, 'EXPENSE_REVIEW', ?, 'PENDING', 0, 0);`,
        [
          opId,
          JSON.stringify({
            expense_id: expenseId,
            decision,
            reviewed_at: now,
            note: note ?? null,
          }),
        ],
      );
    });
  }

  async getTotalExpensesPaise(startDate: number, endDate: number): Promise<number> {
    const row = await this.driver.getFirstAsync<{ total: number | null }>(
      `SELECT SUM(amount_paise) as total FROM expense WHERE deleted_at IS NULL AND created_at >= ? AND created_at <= ?;`,
      [startDate, endDate],
    );
    return row?.total ?? 0;
  }
}
