import type { ISqliteDriver } from '../drivers/driver.interface';
import type {
  CheckoutInput,
  CheckoutResult,
  ISaleRepository,
  SaleItemRow,
  SaleRow,
  SaleWithItems,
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

    // 4. Commit all writes inside an exclusive transaction
    await this.driver.withExclusiveTransaction(async (tx) => {
      // 4.1 Insert sale record
      await tx.runAsync(
        `
        INSERT INTO sale (id, customer_id, created_by, total_paise, payment, sold_at)
        VALUES (?, ?, ?, ?, ?, ?);
        `,
        [saleId, input.customerId ?? null, input.createdBy, totalPaise, input.payment, soldAt],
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
          [sm.id, sm.product_id, input.createdBy, sm.delta_milli, sm.reason, sm.ref_id, sm.at],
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
            input.createdBy,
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
}
