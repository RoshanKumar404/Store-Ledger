import type { ISqliteDriver } from '../drivers/driver.interface';
import { generateUuid } from '../utils/id-generator';

export interface CashCloseRecord {
  id: string;
  closed_date: string;
  created_by: string;
  counted_paise: number;
  expected_paise: number | null;
  diff_paise: number | null;
  closed_at: number;
}

export interface SubmitCashCloseInput {
  closedDate: string;
  createdBy: string;
  countedPaise: number;
  expectedPaise?: number | null;
  diffPaise?: number | null;
  isOwner: boolean;
}

export class CashCloseRepository {
  constructor(private driver: ISqliteDriver) {}

  async list(limit: number = 20): Promise<CashCloseRecord[]> {
    return await this.driver.getAllAsync<CashCloseRecord>(
      `SELECT * FROM cash_close ORDER BY closed_at DESC LIMIT ?;`,
      [limit],
    );
  }

  async submit(input: SubmitCashCloseInput): Promise<CashCloseRecord> {
    const id = generateUuid();
    const opId = generateUuid();
    const closedAt = Date.now();

    await this.driver.withExclusiveTransaction(async (tx) => {
      if (input.isOwner) {
        await tx.runAsync(
          `INSERT INTO cash_close (id, closed_date, created_by, counted_paise, expected_paise, diff_paise, closed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?);`,
          [
            id,
            input.closedDate,
            input.createdBy,
            input.countedPaise,
            input.expectedPaise ?? 0,
            input.diffPaise ?? 0,
            closedAt,
          ],
        );
      } else {
        await tx.runAsync(
          `INSERT INTO cash_close (id, closed_date, created_by, counted_paise, expected_paise, diff_paise, closed_at)
           VALUES (?, ?, ?, ?, NULL, NULL, ?);`,
          [id, input.closedDate, input.createdBy, input.countedPaise, closedAt],
        );
      }

      const payload = {
        id,
        closed_date: input.closedDate,
        counted_paise: input.countedPaise,
        ...(input.isOwner && input.expectedPaise !== undefined
          ? { expected_paise: input.expectedPaise, diff_paise: input.diffPaise }
          : {}),
      };

      await tx.runAsync(
        `INSERT INTO outbox (op_id, type, payload, state, attempts, next_retry_at)
         VALUES (?, 'CASH_CLOSE', ?, 'PENDING', 0, 0);`,
        [opId, JSON.stringify(payload)],
      );
    });

    return {
      id,
      closed_date: input.closedDate,
      created_by: input.createdBy,
      counted_paise: input.countedPaise,
      expected_paise: input.isOwner ? (input.expectedPaise ?? 0) : null,
      diff_paise: input.isOwner ? (input.diffPaise ?? 0) : null,
      closed_at: closedAt,
    };
  }
}
