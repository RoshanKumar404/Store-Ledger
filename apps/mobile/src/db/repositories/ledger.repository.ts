import type { ISqliteDriver } from '../drivers/driver.interface';
import type {
  ILedgerRepository,
  LedgerEntryInput,
  LedgerEntryRow,
  LedgerSummaryRow,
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

  async getLedgerSummaryBetween(startMs: number, endMs: number): Promise<LedgerSummaryRow> {
    const row = await this.driver.getFirstAsync<{
      credit_given_paise: number;
      payments_received_paise: number;
    }>(
      `
      SELECT
        COALESCE(SUM(CASE WHEN reason = 'CREDIT_SALE' THEN delta_paise ELSE 0 END), 0) AS credit_given_paise,
        COALESCE(SUM(CASE WHEN reason = 'PAYMENT' THEN -delta_paise ELSE 0 END), 0) AS payments_received_paise
      FROM ledger_entry
      WHERE at >= ? AND at <= ?;
      `,
      [startMs, endMs],
    );

    return {
      credit_given_paise: row?.credit_given_paise ?? 0,
      payments_received_paise: row?.payments_received_paise ?? 0,
    };
  }
}

