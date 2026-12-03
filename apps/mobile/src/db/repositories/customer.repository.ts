import type { ISqliteDriver } from '../drivers/driver.interface';
import type {
  CustomerInput,
  CustomerRow,
  CustomerWithBalance,
  ICustomerRepository,
} from './interfaces/customer.interface';
import { toLikeInfix } from '../utils/escape-like';

/**
 * CustomerRepository
 *
 * Handles customer persistence, search, and derived udhaar balance aggregation (§4).
 */
export class CustomerRepository implements ICustomerRepository {
  constructor(private driver: ISqliteDriver) {}

  async findById(id: string): Promise<CustomerRow | null> {
    return await this.driver.getFirstAsync<CustomerRow>(
      `SELECT * FROM customer WHERE id = ? AND deleted_at IS NULL;`,
      [id],
    );
  }

  async findByPhoneMatch(phone: string): Promise<CustomerRow[]> {
    const cleaned = phone.trim();
    if (cleaned.length < 4) return [];
    const pattern = toLikeInfix(cleaned);
    return await this.driver.getAllAsync<CustomerRow>(
      `SELECT * FROM customer WHERE deleted_at IS NULL AND phone LIKE ? ESCAPE '\\' LIMIT 5;`,
      [pattern],
    );
  }

  /**
   * Find all customers with dynamically aggregated udhaar balance (§4 derived sum)
   */
  async findAllWithBalance(searchQuery?: string): Promise<CustomerWithBalance[]> {
    let sql = `
      SELECT 
        c.id,
        c.customer_no,
        c.name,
        c.phone,
        c.deleted_at,
        COALESCE(SUM(l.delta_paise), 0) AS owed_paise
      FROM customer c
      LEFT JOIN ledger_entry l ON l.customer_id = c.id
      WHERE c.deleted_at IS NULL
    `;

    const params: unknown[] = [];

    if (searchQuery && searchQuery.trim().length > 0) {
      const pattern = toLikeInfix(searchQuery.trim());
      sql += ` AND (c.name LIKE ? ESCAPE '\\' OR c.phone LIKE ? ESCAPE '\\' OR c.customer_no LIKE ? ESCAPE '\\')`;
      params.push(pattern, pattern, pattern);
    }

    sql += ` GROUP BY c.id ORDER BY c.name COLLATE NOCASE ASC;`;

    return await this.driver.getAllAsync<CustomerWithBalance>(sql, params);
  }

  async upsert(customer: CustomerInput): Promise<void> {
    await this.driver.runAsync(
      `
      INSERT INTO customer (id, customer_no, name, phone, deleted_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        customer_no = COALESCE(excluded.customer_no, customer.customer_no),
        name = excluded.name,
        phone = excluded.phone,
        deleted_at = excluded.deleted_at;
      `,
      [
        customer.id,
        customer.customer_no ?? null,
        customer.name.trim(),
        customer.phone?.trim() ?? null,
        customer.deleted_at ?? null,
      ],
    );
  }

  async softDelete(id: string, deletedAt: number = Date.now()): Promise<void> {
    await this.driver.runAsync(`UPDATE customer SET deleted_at = ? WHERE id = ?;`, [deletedAt, id]);
  }

  async count(): Promise<number> {
    const row = await this.driver.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) AS count FROM customer WHERE deleted_at IS NULL;`,
    );
    return row?.count ?? 0;
  }
}
