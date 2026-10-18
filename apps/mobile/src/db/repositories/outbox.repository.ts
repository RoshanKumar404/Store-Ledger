import type { ISqliteDriver } from '../drivers/driver.interface';
import type {
  IOutboxRepository,
  OutboxEnqueueInput,
  OutboxRow,
} from './interfaces/outbox.interface';

/**
 * OutboxRepository
 *
 * Manages atomic outbox queue operations for offline-first bidirectional synchronization (§6).
 */
export class OutboxRepository implements IOutboxRepository {
  constructor(private driver: ISqliteDriver) {}

  async enqueue(op: OutboxEnqueueInput): Promise<number> {
    const payloadStr = typeof op.payload === 'string' ? op.payload : JSON.stringify(op.payload);

    const result = await this.driver.runAsync(
      `
      INSERT INTO outbox (op_id, type, payload, state, attempts, next_retry_at, last_error)
      VALUES (?, ?, ?, 'PENDING', 0, 0, NULL);
      `,
      [op.op_id, op.type, payloadStr],
    );

    return result.lastInsertRowId;
  }

  async getPendingOps(limit: number = 50): Promise<OutboxRow[]> {
    return await this.driver.getAllAsync<OutboxRow>(
      `
      SELECT * FROM outbox
      WHERE state = 'PENDING'
      ORDER BY local_seq ASC
      LIMIT ?;
      `,
      [limit],
    );
  }

  async markApplied(opId: string): Promise<void> {
    await this.driver.runAsync(`DELETE FROM outbox WHERE op_id = ?;`, [opId]);
  }

  async markRejected(opId: string, error: string): Promise<void> {
    await this.driver.runAsync(
      `UPDATE outbox SET state = 'REJECTED', last_error = ? WHERE op_id = ?;`,
      [error, opId],
    );
  }

  async incrementAttempts(opId: string, error: string, nextRetryAt: number): Promise<void> {
    await this.driver.runAsync(
      `
      UPDATE outbox 
      SET attempts = attempts + 1,
          last_error = ?,
          next_retry_at = ?
      WHERE op_id = ?;
      `,
      [error, nextRetryAt, opId],
    );
  }

  async getPendingCount(): Promise<number> {
    const row = await this.driver.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) AS count FROM outbox WHERE state = 'PENDING';`,
    );
    return row?.count ?? 0;
  }

  async deleteByOpId(opId: string): Promise<void> {
    await this.driver.runAsync(`DELETE FROM outbox WHERE op_id = ?;`, [opId]);
  }
}
