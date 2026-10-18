import type { ISqliteDriver } from '../drivers/driver.interface';
import type {
  ILedgerRepository,
  LedgerEntryInput,
  LedgerEntryRow,
} from './interfaces/ledger.interface';
import { generateUuid } from '../utils/id-generator';

/**
 * LedgerRepository
 *
 * Manages append-only customer credit (udhaar) ledger event stream (§4).
 */
export class LedgerRepository implements ILedgerRepository {
  constructor(private driver: ISqliteDriver) {}

  async getCustomerBalancePaise(customerId: string): Promise<number> {
    const row = await this.driver.getFirstAsync<{ balance_paise: number }>(
      `
      SELECT COALESCE(SUM(delta_paise), 0) AS balance_paise
      FROM ledger_entry
      WHERE customer_id = ?;
      `,
      [customerId],
    );
    return row?.balance_paise ?? 0;
  }

  async recordEntry(entry: LedgerEntryInput): Promise<string> {
    const id = entry.id ?? generateUuid();
    const timestamp = entry.at ?? Date.now();

    await this.driver.runAsync(
      `
      INSERT INTO ledger_entry (id, customer_id, created_by, delta_paise, reason, ref_id, at)
      VALUES (?, ?, ?, ?, ?, ?, ?);
      `,
      [
        id,
        entry.customer_id,
        entry.created_by,
        entry.delta_paise,
        entry.reason,
        entry.ref_id ?? null,
        timestamp,
      ],
    );

    return id;
  }

  async getEntriesForCustomer(customerId: string, limit: number = 50): Promise<LedgerEntryRow[]> {
    return await this.driver.getAllAsync<LedgerEntryRow>(
      `
      SELECT * FROM ledger_entry
      WHERE customer_id = ?
      ORDER BY at DESC
      LIMIT ?;
      `,
      [customerId, limit],
    );
  }
}
