import type { ISqliteDriver } from '../drivers/driver.interface';
import type {
  CheckoutInput,
  CheckoutResult,
  ISaleRepository,
  SaleItemRow,
  SaleRow,
  SaleWithItems,
  SalesSummaryRow,
  DailySalesDataPoint,
} from './interfaces/sale.interface';
import { calculateLineTotal, calculateSaleTotal } from '@kirana/shared';
import type { CreateSalePayload } from '@kirana/shared';
import { generateUuid } from '../utils/id-generator';

/**
 * SaleRepository
 *
 * Orchestrates atomic counter checkout (§3.1) and sales retrieval.
 * Single Responsibility: Sales transactions, line items, and their atomic outbox coupling.
 */
export class SaleRepository implements ISaleRepository {
  constructor(private driver: ISqliteDriver) {}

  /**
   * Execute atomic POS checkout.
   * Enforces that business entities (sale, items, stock_movement, ledger_entry)
   * and the corresponding outbox sync op commit together in one exclusive transaction.
   */
  async executeCheckout(input: CheckoutInput): Promise<CheckoutResult> {
    if (!input.items || input.items.length === 0) {
      throw new Error('Checkout requires at least one sale item');
    }

    if (input.payment === 'CREDIT' && !input.customerId) {
      throw new Error('Credit sales require a valid customer');
    }

    const saleId = input.saleId ?? generateUuid();
    const opId = generateUuid();
    const soldAt = input.soldAt ?? Date.now();

    // 1. Calculate line totals and grand sale total using shared half-up math
    const processedItems = input.items.map((item) => {
      const lineTotalPaise = calculateLineTotal(item.qtyMilli, item.unitPricePaise);
      return {
        id: generateUuid(),
        productId: item.productId,
        qtyMilli: item.qtyMilli,
        unitPricePaise: item.unitPricePaise,
        lineTotalPaise,
      };
    });

    const totalPaise = calculateSaleTotal(processedItems);

    // 2. Prepare stock movements and optional ledger entry
    const stockMovements = processedItems.map((item) => ({
      id: generateUuid(),
      product_id: item.productId,
      delta_milli: -item.qtyMilli,
      reason: 'SALE' as const,
      ref_id: saleId,
      at: soldAt,
    }));

    const ledgerEntry =
      input.payment === 'CREDIT' && input.customerId
        ? {
            id: generateUuid(),
            customer_id: input.customerId,
            delta_paise: totalPaise,
            reason: 'CREDIT_SALE' as const,
            ref_id: saleId,
            at: soldAt,
          }
        : null;

    // 3. Prepare payload conforming to shared CreateSalePayload contract
    const outboxPayload: CreateSalePayload = {
      sale: {
        id: saleId,
        customer_id: input.customerId ?? null,
        total_paise: totalPaise,
        payment: input.payment,
        sold_at: soldAt,
      },
      items: processedItems.map((i) => ({
        id: i.id,
        sale_id: saleId,
        product_id: i.productId,
        qty_milli: i.qtyMilli,
        unit_price_paise: i.unitPricePaise,
        line_total_paise: i.lineTotalPaise,
      })),
      movements: stockMovements,
      ledger_entry: ledgerEntry,
    };

    const createdBy = input.createdBy || 'owner';

    // 4. Commit all writes inside an exclusive transaction
    await this.driver.withExclusiveTransaction(async (tx) => {
      // 4.1 Insert sale record
      await tx.runAsync(
        `
        INSERT INTO sale (id, customer_id, created_by, total_paise, payment, sold_at)
        VALUES (?, ?, ?, ?, ?, ?);
        `,
        [saleId, input.customerId ?? null, createdBy, totalPaise, input.payment, soldAt],
      );

      // 4.2 Insert sale_item rows
      for (const item of processedItems) {
        await tx.runAsync(
          `
          INSERT INTO sale_item (id, sale_id, product_id, qty_milli, unit_price_paise, line_total_paise)
          VALUES (?, ?, ?, ?, ?, ?);
          `,
          [
            item.id,
            saleId,
            item.productId,
            item.qtyMilli,
            item.unitPricePaise,
            item.lineTotalPaise,
          ],
        );
      }

      // 4.3 Insert negative stock movements
      for (const sm of stockMovements) {
        await tx.runAsync(
          `
          INSERT INTO stock_movement (id, product_id, created_by, delta_milli, reason, ref_id, at)
          VALUES (?, ?, ?, ?, ?, ?, ?);
          `,
          [sm.id, sm.product_id, createdBy, sm.delta_milli, sm.reason, sm.ref_id, sm.at],
        );
      }

      // 4.4 If Credit sale, insert ledger entry for customer debt
      if (ledgerEntry) {
        await tx.runAsync(
          `
          INSERT INTO ledger_entry (id, customer_id, created_by, delta_paise, reason, ref_id, at)
          VALUES (?, ?, ?, ?, ?, ?, ?);
          `,
          [
            ledgerEntry.id,
            ledgerEntry.customer_id,
            createdBy,
            ledgerEntry.delta_paise,
            ledgerEntry.reason,
            ledgerEntry.ref_id,
            ledgerEntry.at,
          ],
        );
      }

      // 4.5 Enqueue outbox sync operation
      await tx.runAsync(
        `
        INSERT INTO outbox (op_id, type, payload, state, attempts, next_retry_at, last_error)
        VALUES (?, 'CREATE_SALE', ?, 'PENDING', 0, 0, NULL);
        `,
        [opId, JSON.stringify(outboxPayload)],
      );
    });

    return {
      saleId,
      totalPaise,
      opId,
      itemsCount: processedItems.length,
    };
  }

  async findById(id: string): Promise<SaleWithItems | null> {
    const sale = await this.driver.getFirstAsync<SaleRow>(`SELECT * FROM sale WHERE id = ?;`, [id]);

    if (!sale) return null;

    const items = await this.driver.getAllAsync<SaleItemRow>(
      `SELECT * FROM sale_item WHERE sale_id = ?;`,
      [id],
    );

    return {
      ...sale,
      items,
    };
  }

  async findRecent(limit: number = 20): Promise<SaleRow[]> {
    return await this.driver.getAllAsync<SaleRow>(
      `SELECT * FROM sale ORDER BY sold_at DESC LIMIT ?;`,
      [limit],
    );
  }

  async getFrequentProductIds(limit: number = 8): Promise<string[]> {
    const rows = await this.driver.getAllAsync<{ product_id: string }>(
      `SELECT product_id, COUNT(*) as freq FROM sale_item GROUP BY product_id ORDER BY freq DESC LIMIT ?;`,
      [limit],
    );
    return rows.map((r) => r.product_id);
  }

  async getSalesSummaryBetween(startMs: number, endMs: number): Promise<SalesSummaryRow> {
    const row = await this.driver.getFirstAsync<{
      total_paise: number;
      sales_count: number;
      cash_paise: number;
      upi_paise: number;
      credit_paise: number;
    }>(
      `
      SELECT
        COALESCE(SUM(total_paise), 0) AS total_paise,
        COUNT(*) AS sales_count,
        COALESCE(SUM(CASE WHEN payment = 'CASH' THEN total_paise ELSE 0 END), 0) AS cash_paise,
        COALESCE(SUM(CASE WHEN payment = 'UPI' THEN total_paise ELSE 0 END), 0) AS upi_paise,
        COALESCE(SUM(CASE WHEN payment = 'CREDIT' THEN total_paise ELSE 0 END), 0) AS credit_paise
      FROM sale
      WHERE sold_at >= ? AND sold_at <= ?;
      `,
      [startMs, endMs],
    );

    return {
      total_paise: row?.total_paise ?? 0,
      sales_count: row?.sales_count ?? 0,
      cash_paise: row?.cash_paise ?? 0,
      upi_paise: row?.upi_paise ?? 0,
      credit_paise: row?.credit_paise ?? 0,
    };
  }

  async getDailySalesBetween(startMs: number, endMs: number): Promise<DailySalesDataPoint[]> {
    const rows = await this.driver.getAllAsync<{
      day_str: string;
      total_paise: number;
      sales_count: number;
    }>(
      `
      SELECT
        strftime('%Y-%m-%d', (sold_at + 19800000) / 1000, 'unixepoch') AS day_str,
        COALESCE(SUM(total_paise), 0) AS total_paise,
        COUNT(*) AS sales_count
      FROM sale
      WHERE sold_at >= ? AND sold_at <= ?
      GROUP BY day_str
      ORDER BY day_str ASC;
      `,
      [startMs, endMs],
    );

    return rows.map((r) => {
      const parts = r.day_str.split('-');
      const dayNum = parseInt(parts[2] || '1', 10);
      return {
        date: r.day_str,
        dayNumber: dayNum,
        total_paise: r.total_paise,
        count: r.sales_count,
      };
    });
  }

  /**
   * Staff view of their own sales receipts (§FE-28, §8.3)
   */
  async getMyBills(userId: string, limit: number = 50): Promise<Array<{
    id: string;
    total_paise: number;
    payment: string;
    sold_at: number;
    decision: string | null;
    review_note: string | null;
  }>> {
    return await this.driver.getAllAsync(
      `
      SELECT s.id, s.total_paise, s.payment, s.sold_at,
             r.decision, r.note AS review_note
      FROM sale s
      LEFT JOIN sale_review r ON r.sale_id = s.id
      WHERE s.created_by = ?
      ORDER BY s.sold_at DESC
      LIMIT ?;
      `,
      [userId, limit],
    );
  }

  /**
   * Owner view of pending unverified sales submitted by staff (§FE-32)
   */
  async getPendingReviews(ownerId: string, limit: number = 50): Promise<Array<{
    id: string;
    created_by: string;
    total_paise: number;
    payment: string;
    sold_at: number;
    flags: string | null;
  }>> {
    return await this.driver.getAllAsync(
      `
      SELECT s.id, s.created_by, s.total_paise, s.payment, s.sold_at,
             (SELECT GROUP_CONCAT(flag, ', ') FROM sale_flag WHERE sale_id = s.id) as flags
      FROM sale s
      LEFT JOIN sale_review r ON r.sale_id = s.id
      WHERE (r.decision IS NULL OR r.decision = 'UNVERIFIED')
        AND s.created_by != ?
      ORDER BY s.sold_at DESC
      LIMIT ?;
      `,
      [ownerId, limit],
    );
  }

  /**
   * Bulk verify up to 50 sales (§FE-32)
   */
  async verifySales(saleIds: string[], reviewerId: string): Promise<void> {
    if (saleIds.length === 0) return;
    const now = Date.now();
    const opId = generateUuid();

    await this.driver.withExclusiveTransaction(async (tx) => {
      for (const id of saleIds) {
        await tx.runAsync(
          `INSERT INTO sale_review (sale_id, decision, reviewed_by, reviewed_at, note)
           VALUES (?, 'VERIFIED', ?, ?, NULL)
           ON CONFLICT(sale_id) DO UPDATE SET
             decision = 'VERIFIED',
             reviewed_by = excluded.reviewed_by,
             reviewed_at = excluded.reviewed_at,
             note = NULL;`,
          [id, reviewerId, now],
        );
      }

      const payload = {
        sale_ids: saleIds,
        decision: 'VERIFIED',
        reviewed_at: now,
      };

      await tx.runAsync(
        `INSERT INTO outbox (op_id, type, payload, state, attempts, next_retry_at)
         VALUES (?, 'SALE_REVIEW', ?, 'PENDING', 0, 0);`,
        [opId, JSON.stringify(payload)],
      );
    });
  }

  /**
   * Void a sale with required reason note (§FE-32)
   */
  async voidSale(saleId: string, reviewerId: string, reason: string): Promise<void> {
    const now = Date.now();
    const opId = generateUuid();

    await this.driver.withExclusiveTransaction(async (tx) => {
      await tx.runAsync(
        `INSERT INTO sale_review (sale_id, decision, reviewed_by, reviewed_at, note)
         VALUES (?, 'VOIDED', ?, ?, ?)
         ON CONFLICT(sale_id) DO UPDATE SET
           decision = 'VOIDED',
           reviewed_by = excluded.reviewed_by,
           reviewed_at = excluded.reviewed_at,
           note = excluded.note;`,
        [saleId, reviewerId, now, reason],
      );

      const payload = {
        sale_ids: [saleId],
        decision: 'VOIDED',
        note: reason,
        reviewed_at: now,
      };

      await tx.runAsync(
        `INSERT INTO outbox (op_id, type, payload, state, attempts, next_retry_at)
         VALUES (?, 'SALE_REVIEW', ?, 'PENDING', 0, 0);`,
        [opId, JSON.stringify(payload)],
      );
    });
  }
}

