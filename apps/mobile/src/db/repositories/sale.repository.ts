import type { ISqliteDriver } from '../drivers/driver.interface';
import { toLikeInfix } from '../utils/escape-like';
import type {
  BillsListRow,
  BillsPageFilter,
  CheckoutInput,
  CheckoutResult,
  EditSaleInput,
  CustomerPurchaseSummary,
  CustomerTopProductRow,
  ISaleRepository,
  SaleItemRow,
  SaleRow,
  SaleWithItems,
  SalesSummaryRow,
  DailySalesDataPoint,
} from './interfaces/sale.interface';
import { calculateLineTotal, calculateSaleTotal, toBaseMilli, OP_TYPES } from '@kirana/shared';
import type { CreateSalePayload, SaleEditPayload } from '@kirana/shared';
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

    // 1. Calculate line totals and base quantities using shared integer math
    const processedItems = input.items.map((item) => {
      const lineTotalPaise = calculateLineTotal(item.qtyMilli, item.unitPricePaise);
      const unitFactorMilli = item.unitFactorMilli ?? 1000;
      const baseQtyMilli = item.baseQtyMilli ?? toBaseMilli(item.qtyMilli, unitFactorMilli);
      return {
        id: generateUuid(),
        productId: item.productId,
        qtyMilli: item.qtyMilli,
        unitPricePaise: item.unitPricePaise,
        lineTotalPaise,
        unitId: item.unitId ?? null,
        unitName: item.unitName ?? '',
        unitFactorMilli,
        baseQtyMilli,
      };
    });

    const totalPaise = calculateSaleTotal(processedItems);

    // 2. Prepare stock movements (in base units) and optional ledger entry
    const stockMovements = processedItems.map((item) => ({
      id: generateUuid(),
      product_id: item.productId,
      delta_milli: -item.baseQtyMilli,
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
        unit_id: i.unitId,
        unit_name: i.unitName,
        unit_factor_milli: i.unitFactorMilli,
        base_qty_milli: i.baseQtyMilli,
      })),
      movements: stockMovements,
      ledger_entry: ledgerEntry,
    };

    const createdBy = input.createdBy || 'owner';
    let allocatedBillNo = '';

    // 4. Commit all writes inside an exclusive transaction
    await this.driver.withExclusiveTransaction(async (tx) => {
      // 4.0a Allocate bill_no atomically inside the same transaction (§FE-40)
      const dcRow = await tx.getFirstAsync<{ value: string }>(
        `SELECT value FROM sync_state WHERE key = 'device_code';`,
      );
      const deviceCode = dcRow?.value && /^D[0-9]{1,2}$/.test(dcRow.value) ? dcRow.value : 'D1';
      let actorTag = 'OWN';
      if (createdBy && createdBy !== 'owner') {
        const udRow = await tx
          .getFirstAsync<{ name: string | null; display_name: string | null; role: string }>(
            `SELECT name, display_name, role FROM user_directory WHERE id = ?;`,
            [createdBy],
          )
          .catch(() => null);
        if (udRow?.role === 'OWNER') {
          actorTag = 'OWN';
        } else {
          const rawLabel = (udRow?.display_name || udRow?.name || createdBy).toUpperCase().replace(/[^A-Z0-9]/g, '');
          actorTag = rawLabel.slice(0, 6) || 'STF';
          if (actorTag.length < 2) actorTag = `${actorTag}S`;
        }
      }
      const seqKey = `bill_seq:${actorTag}`;
      const seqRow = await tx.getFirstAsync<{ value: string }>(
        `SELECT value FROM sync_state WHERE key = ?;`,
        [seqKey],
      );
      const prefix = `${deviceCode}-${actorTag}-`;
      const existingBills = await tx.getAllAsync<{ bill_no: string }>(
        `SELECT bill_no FROM sale WHERE bill_no LIKE ?;`,
        [`${prefix}%`],
      );
      let maxExistingSeq = 0;
      for (const b of existingBills) {
        const suffix = b.bill_no.slice(prefix.length);
        if (/^[0-9]+$/.test(suffix)) {
          const n = parseInt(suffix, 10);
          if (n > maxExistingSeq) maxExistingSeq = n;
        }
      }
      const nextSeq = Math.max(parseInt(seqRow?.value ?? '0', 10) || 0, maxExistingSeq) + 1;
      allocatedBillNo = `${prefix}${String(nextSeq).padStart(6, '0')}`;
      await tx.runAsync(
        `INSERT INTO sync_state (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value;`,
        [seqKey, String(nextSeq)],
      );
      outboxPayload.sale.bill_no = allocatedBillNo;

      // 4.0b Enforce non-negative stock invariant (in base units) for every sold item
      const qtyByProduct = new Map<string, number>();
      for (const item of processedItems) {
        qtyByProduct.set(item.productId, (qtyByProduct.get(item.productId) ?? 0) + item.baseQtyMilli);
      }
      for (const [productId, requiredQty] of qtyByProduct.entries()) {
        const prodRow = await tx.getFirstAsync<{ name: string; unit: string }>(
          `SELECT name, unit FROM product WHERE id = ?;`,
          [productId],
        );
        if (
          prodRow &&
          ['pc', 'pkt', 'box', 'bottle'].includes(prodRow.unit) &&
          requiredQty % 1000 !== 0
        ) {
          throw new Error(`Quantity for ${prodRow.name} must be a whole ${prodRow.unit} count.`);
        }
        const stockRow = await tx.getFirstAsync<{ stock_milli: number }>(
          `SELECT
             CASE
               WHEN sl.product_id IS NOT NULL THEN
                 sl.stock_milli + COALESCE(
                   SUM(CASE WHEN m.at > sl.updated_at THEN m.delta_milli ELSE 0 END),
                   0
                 )
               ELSE COALESCE(SUM(m.delta_milli), 0)
             END AS stock_milli
           FROM product p
           LEFT JOIN stock_level sl ON sl.product_id = p.id
           LEFT JOIN stock_movement m ON m.product_id = p.id
             AND NOT EXISTS (
               SELECT 1 FROM movement_review r
               WHERE r.movement_id = m.id AND r.decision = 'REJECTED'
             )
           WHERE p.id = ?
           GROUP BY p.id, sl.product_id, sl.stock_milli, sl.updated_at;`,
          [productId],
        );
        const available = stockRow?.stock_milli ?? 0;
        if (available < requiredQty) {
          const availFormatted = Number((available / 1000).toFixed(3)).toString();
          throw new Error(
            `Insufficient stock for ${prodRow?.name || 'item'} (${availFormatted} available). Stock cannot go negative.`,
          );
        }
      }

      // 4.1 Insert sale record
      await tx.runAsync(
        `
        INSERT INTO sale (id, bill_no, customer_id, created_by, total_paise, payment, sold_at)
        VALUES (?, ?, ?, ?, ?, ?, ?);
        `,
        [saleId, allocatedBillNo, input.customerId ?? null, createdBy, totalPaise, input.payment, soldAt],
      );

      // 4.2 Insert sale_item rows
      for (const item of processedItems) {
        await tx.runAsync(
          `
          INSERT INTO sale_item (
            id, sale_id, product_id, qty_milli, unit_price_paise, line_total_paise,
            unit_id, unit_name, unit_factor_milli, base_qty_milli
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
          `,
          [
            item.id,
            saleId,
            item.productId,
            item.qtyMilli,
            item.unitPricePaise,
            item.lineTotalPaise,
            item.unitId,
            item.unitName,
            item.unitFactorMilli,
            item.baseQtyMilli,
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
      billNo: allocatedBillNo,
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
      `SELECT i.product_id
       FROM sale_item i
       JOIN sale s ON s.id = i.sale_id
       LEFT JOIN sale_review r ON r.sale_id = s.id
       WHERE COALESCE(r.decision, '') != 'VOIDED'
       GROUP BY i.product_id
       ORDER BY MAX(s.sold_at) DESC
       LIMIT ?;`,
      [limit],
    );
    return rows.map((r) => r.product_id);
  }

  async getSalesSummaryBetween(startMs: number, endMs: number, ownerId?: string): Promise<SalesSummaryRow> {
    const ownerClause = ownerId ? 'OR sale.created_by = ?' : '';
    const params: unknown[] = ownerId ? [startMs, endMs, ownerId] : [startMs, endMs];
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
      WHERE sold_at >= ? AND sold_at <= ?
        AND NOT EXISTS (
          SELECT 1 FROM sale_review r WHERE r.sale_id = sale.id AND r.decision = 'VOIDED'
        )
        AND (
          EXISTS (SELECT 1 FROM sale_review r WHERE r.sale_id = sale.id AND r.decision = 'VERIFIED')
          OR sale.created_by = 'owner'
          OR EXISTS (SELECT 1 FROM user_directory ud WHERE ud.id = sale.created_by AND ud.role = 'OWNER')
          ${ownerClause}
        );
      `,
      params,
    );

    return {
      total_paise: row?.total_paise ?? 0,
      sales_count: row?.sales_count ?? 0,
      cash_paise: row?.cash_paise ?? 0,
      upi_paise: row?.upi_paise ?? 0,
      credit_paise: row?.credit_paise ?? 0,
    };
  }

  async getDailySalesBetween(
    startMs: number,
    endMs: number,
    ownerId?: string,
  ): Promise<DailySalesDataPoint[]> {
    const ownerClause = ownerId ? 'OR sale.created_by = ?' : '';
    const params: unknown[] = ownerId ? [startMs, endMs, ownerId] : [startMs, endMs];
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
        AND NOT EXISTS (
          SELECT 1 FROM sale_review r WHERE r.sale_id = sale.id AND r.decision = 'VOIDED'
        )
        AND (
          EXISTS (SELECT 1 FROM sale_review r WHERE r.sale_id = sale.id AND r.decision = 'VERIFIED')
          OR sale.created_by = 'owner'
          OR EXISTS (SELECT 1 FROM user_directory ud WHERE ud.id = sale.created_by AND ud.role = 'OWNER')
          ${ownerClause}
        )
      GROUP BY day_str
      ORDER BY day_str ASC;
      `,
      params,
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

  async getEarliestActivityAt(): Promise<number | null> {
    const row = await this.driver.getFirstAsync<{ earliest_ms: number | null }>(
      `SELECT MIN(ts) AS earliest_ms FROM (
         SELECT MIN(sold_at) AS ts FROM sale
         UNION ALL
         SELECT MIN(at) AS ts FROM stock_movement
       );`,
    );
    return row?.earliest_ms ?? null;
  }

  async getDistinctBillSellers(excludeUserId: string): Promise<Array<{ id: string; name: string }>> {
    const rows = await this.driver
      .getAllAsync<{ id: string; name: string }>(
        `SELECT DISTINCT s.created_by AS id,
                COALESCE(ud.display_name, ud.name, 'Salesman ' || substr(s.created_by, 1, 4)) AS name
         FROM sale s
         LEFT JOIN user_directory ud ON ud.id = s.created_by
         WHERE s.created_by != ? AND s.created_by != 'owner' AND COALESCE(ud.role, '') != 'OWNER'
         UNION
         SELECT id, COALESCE(display_name, name, 'Salesman') AS name
         FROM user_directory
         WHERE id != ? AND role = 'SALESMAN' AND active = 1
         ORDER BY name ASC;`,
        [excludeUserId, excludeUserId],
      )
      .catch(() => []);
    const seen = new Set<string>();
    return rows.filter((r) => {
      if (seen.has(r.id)) return false;
      seen.add(r.id);
      return true;
    });
  }

  /**
   * Keyset-paged Bills List with escaped LIKE search and role-aware filters (§FE-43, v3.1 §5).
   */
  async queryBillsPage(filter: BillsPageFilter): Promise<BillsListRow[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (filter.createdBy) {
      clauses.push('s.created_by = ?');
      params.push(filter.createdBy);
    }
    if (filter.excludeEditedAndVerified) {
      clauses.push("COALESCE(r.note, '') != 'Edited & Verified'");
    }
    if (filter.excludeCreatedBy) {
      clauses.push("(s.created_by != ? OR r.note = 'Edited & Verified')");
      params.push(filter.excludeCreatedBy);
    }
    if (filter.customerId) {
      clauses.push('s.customer_id = ?');
      params.push(filter.customerId);
    }
    if (filter.payment) {
      clauses.push('s.payment = ?');
      params.push(filter.payment);
    }
    if (filter.dateFromMs !== undefined) {
      clauses.push('s.sold_at >= ?');
      params.push(filter.dateFromMs);
    }
    if (filter.dateToMs !== undefined) {
      clauses.push('s.sold_at <= ?');
      params.push(filter.dateToMs);
    }
    if (filter.status === 'CANCELLED') {
      clauses.push("r.decision = 'VOIDED'");
    } else if (filter.status === 'ACTIVE') {
      clauses.push("(r.decision IS NULL OR r.decision != 'VOIDED')");
    } else if (filter.status === 'UNVERIFIED') {
      clauses.push('r.decision IS NULL');
    }

    const q = filter.search?.trim();
    if (q) {
      const pattern = toLikeInfix(q);
      clauses.push(
        "(s.bill_no LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR c.phone LIKE ? ESCAPE '\\' OR c.customer_no LIKE ? ESCAPE '\\')",
      );
      params.push(pattern, pattern, pattern, pattern);
    }

    if (filter.cursor) {
      clauses.push('(s.sold_at < ? OR (s.sold_at = ? AND s.id < ?))');
      params.push(filter.cursor.soldAt, filter.cursor.soldAt, filter.cursor.id);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const flagSelect = filter.includeFlagCount
      ? '(SELECT COUNT(*) FROM sale_flag f WHERE f.sale_id = s.id) AS flag_count'
      : '0 AS flag_count';
    const limit = filter.limit ?? 30;
    params.push(limit);

    return await this.driver.getAllAsync<BillsListRow>(
      `
      SELECT s.id, s.bill_no, s.customer_id, c.name AS customer_name, c.customer_no,
             s.created_by, COALESCE(ud.display_name, ud.name) AS created_by_name,
             ud.role AS created_by_role,
             s.total_paise, s.payment, s.sold_at,
             r.decision, r.note AS review_note,
             ${flagSelect}
      FROM sale s
      LEFT JOIN customer c ON c.id = s.customer_id
      LEFT JOIN user_directory ud ON ud.id = s.created_by
      LEFT JOIN sale_review r ON r.sale_id = s.id
      ${whereSql}
      ORDER BY s.sold_at DESC, s.id DESC
      LIMIT ?;
      `,
      params,
    );
  }

  /**
   * Customer purchase summary excluding VOIDED bills (§FE-45, v3.1 §6.3).
   * Computes average bill in integer paise using half-up rounding.
   */
  async getCustomerPurchaseSummary(
    customerId: string,
    createdBy?: string,
  ): Promise<CustomerPurchaseSummary> {
    const params: unknown[] = [customerId];
    const userClause = createdBy ? 'AND s.created_by = ?' : '';
    if (createdBy) params.push(createdBy);

    const row = await this.driver.getFirstAsync<{
      bills: number;
      total_paise: number;
      last_at: number | null;
    }>(
      `
      SELECT COUNT(*) AS bills,
             COALESCE(SUM(s.total_paise), 0) AS total_paise,
             MAX(s.sold_at) AS last_at
      FROM sale s
      WHERE s.customer_id = ?
        ${userClause}
        AND NOT EXISTS (
          SELECT 1 FROM sale_review r WHERE r.sale_id = s.id AND r.decision = 'VOIDED'
        );
      `,
      params,
    );

    const bills = row?.bills ?? 0;
    const totalPaise = row?.total_paise ?? 0;
    const avgBillPaise = bills > 0 ? Math.floor((totalPaise + Math.floor(bills / 2)) / bills) : 0;

    return {
      bills,
      total_paise: totalPaise,
      avg_bill_paise: avgBillPaise,
      last_at: row?.last_at ?? null,
    };
  }

  /**
   * Top products bought by a customer excluding VOIDED bills (§FE-45, v3.1 §6.3).
   */
  async getCustomerTopProducts(
    customerId: string,
    limit: number = 10,
  ): Promise<CustomerTopProductRow[]> {
    return await this.driver.getAllAsync<CustomerTopProductRow>(
      `
      SELECT p.id AS product_id, p.name, p.unit, SUM(i.qty_milli) AS qty_milli
      FROM sale_item i
      JOIN sale s ON s.id = i.sale_id
      JOIN product p ON p.id = i.product_id
      WHERE s.customer_id = ?
        AND NOT EXISTS (
          SELECT 1 FROM sale_review r WHERE r.sale_id = s.id AND r.decision = 'VOIDED'
        )
      GROUP BY p.id
      ORDER BY qty_milli DESC
      LIMIT ?;
      `,
      [customerId, limit],
    );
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
    bill_no: string | null;
    created_by: string;
    total_paise: number;
    payment: string;
    sold_at: number;
    flags: string | null;
  }>> {
    return await this.driver.getAllAsync(
      `
      SELECT s.id, s.bill_no, s.created_by, s.total_paise, s.payment, s.sold_at,
             (SELECT GROUP_CONCAT(flag, ', ') FROM sale_flag WHERE sale_id = s.id) as flags
      FROM sale s
      LEFT JOIN sale_review r ON r.sale_id = s.id
      WHERE s.created_by != ? AND (r.decision IS NULL OR r.decision = 'UNVERIFIED')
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

        const opId = generateUuid();
        const payload = {
          id: generateUuid(),
          sale_id: id,
          decision: 'VERIFIED',
          note: null,
          reviewed_at: now,
        };

        await tx.runAsync(
          `INSERT INTO outbox (op_id, type, payload, state, attempts, next_retry_at)
           VALUES (?, 'SALE_REVIEW', ?, 'PENDING', 0, 0);`,
          [opId, JSON.stringify(payload)],
        );
      }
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
        id: generateUuid(),
        sale_id: saleId,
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

  /**
   * Edit an existing unverified bill in place using a single idempotent SALE_EDIT op.
   * Preserves the original sale ID, bill_no, and salesman created_by, adjusts stock & credit deltas,
   * and marks the bill Edited & Verified when edited by an owner/verifier.
   */
  async editSale(input: EditSaleInput): Promise<CheckoutResult> {
    if (!input.items || input.items.length === 0) {
      throw new Error('Bill must contain at least one item');
    }
    if (input.payment === 'CREDIT' && !input.customerId) {
      throw new Error('Credit sales require a valid customer');
    }

    const now = Date.now();
    const opId = generateUuid();
    const reviewId = generateUuid();
    const editedBy = input.editedBy || 'owner';

    const processedItems = input.items.map((item) => {
      const lineTotalPaise = calculateLineTotal(item.qtyMilli, item.unitPricePaise);
      const unitFactorMilli = item.unitFactorMilli ?? 1000;
      const baseQtyMilli = item.baseQtyMilli ?? toBaseMilli(item.qtyMilli, unitFactorMilli);
      return {
        id: generateUuid(),
        productId: item.productId,
        qtyMilli: item.qtyMilli,
        unitPricePaise: item.unitPricePaise,
        lineTotalPaise,
        unitId: item.unitId ?? null,
        unitName: item.unitName ?? '',
        unitFactorMilli,
        baseQtyMilli,
      };
    });

    const totalPaise = calculateSaleTotal(processedItems);
    let existingBillNo = '';

    await this.driver.withExclusiveTransaction(async (tx) => {
      const oldSale = await tx.getFirstAsync<{
        id: string;
        bill_no: string | null;
        customer_id: string | null;
        payment: 'CASH' | 'UPI' | 'CREDIT';
        total_paise: number;
        created_by: string;
      }>(
        `SELECT id, bill_no, customer_id, payment, total_paise, created_by FROM sale WHERE id = ?;`,
        [input.saleId],
      );
      if (!oldSale) {
        throw new Error('Original bill not found');
      }

      const oldReview = await tx.getFirstAsync<{ decision: string }>(
        `SELECT decision FROM sale_review WHERE sale_id = ?;`,
        [input.saleId],
      );
      if (oldReview?.decision === 'VOIDED' || oldReview?.decision === 'VERIFIED') {
        throw new Error('Only unverified bills can be edited');
      }

      const billOwnerId = oldSale.created_by || editedBy;
      const isOwnerEditingStaffBill = editedBy !== billOwnerId;
      existingBillNo = oldSale.bill_no || `#${oldSale.id.slice(0, 8).toUpperCase()}`;

      // 1. Compute per-product stock delta (oldQty - newQty) and validate non-negative stock
      const oldItems = await tx.getAllAsync<{
        product_id: string;
        qty_milli: number;
        unit_factor_milli: number;
        base_qty_milli: number | null;
      }>(
        `SELECT product_id, qty_milli, unit_factor_milli, base_qty_milli
         FROM sale_item WHERE sale_id = ?;`,
        [input.saleId],
      );
      const oldQtyByProd = new Map<string, number>();
      for (const oldItem of oldItems) {
        const baseQtyMilli =
          oldItem.base_qty_milli ?? toBaseMilli(oldItem.qty_milli, oldItem.unit_factor_milli ?? 1000);
        oldQtyByProd.set(
          oldItem.product_id,
          (oldQtyByProd.get(oldItem.product_id) ?? 0) + baseQtyMilli,
        );
      }
      const newQtyByProd = new Map<string, number>();
      for (const item of processedItems) {
        newQtyByProd.set(
          item.productId,
          (newQtyByProd.get(item.productId) ?? 0) + item.baseQtyMilli,
        );
      }

      const allProdIds = new Set([...oldQtyByProd.keys(), ...newQtyByProd.keys()]);
      for (const productId of allProdIds) {
        const oldQty = oldQtyByProd.get(productId) ?? 0;
        const newQty = newQtyByProd.get(productId) ?? 0;
        const diffMilli = oldQty - newQty; // negative if selling more, positive if returning stock
        if (diffMilli < 0) {
          const prodRow = await tx.getFirstAsync<{ name: string }>(
            `SELECT name FROM product WHERE id = ?;`,
            [productId],
          );
          const stockRow = await tx.getFirstAsync<{ stock_milli: number }>(
            `SELECT
               CASE
                 WHEN sl.product_id IS NOT NULL THEN
                   sl.stock_milli + COALESCE(
                     SUM(CASE WHEN m.at > sl.updated_at THEN m.delta_milli ELSE 0 END),
                     0
                   )
                 ELSE COALESCE(SUM(m.delta_milli), 0)
               END AS stock_milli
             FROM product p
             LEFT JOIN stock_level sl ON sl.product_id = p.id
             LEFT JOIN stock_movement m ON m.product_id = p.id
               AND NOT EXISTS (
                 SELECT 1 FROM movement_review r
                 WHERE r.movement_id = m.id AND r.decision = 'REJECTED'
               )
             WHERE p.id = ?
             GROUP BY p.id, sl.product_id, sl.stock_milli, sl.updated_at;`,
            [productId],
          );
          const available = stockRow?.stock_milli ?? 0;
          if (available + diffMilli < 0) {
            const availFormatted = Number(((available + oldQty) / 1000).toFixed(3)).toString();
            throw new Error(
              `Insufficient stock for ${prodRow?.name || 'item'} (${availFormatted} available). Stock cannot go negative.`,
            );
          }
        }
      }

      // 2. Apply stock adjustments only for changed quantities
      for (const productId of allProdIds) {
        const diffMilli = (oldQtyByProd.get(productId) ?? 0) - (newQtyByProd.get(productId) ?? 0);
        if (diffMilli !== 0) {
          await tx.runAsync(
            `INSERT INTO stock_movement (id, product_id, created_by, delta_milli, reason, ref_id, at)
             VALUES (?, ?, ?, ?, 'ADJUSTMENT', ?, ?);`,
            [generateUuid(), productId, editedBy, diffMilli, input.saleId, now],
          );
          await tx.runAsync(
            `UPDATE stock_level SET stock_milli = stock_milli + ?, updated_at = ? WHERE product_id = ?;`,
            [diffMilli, now, productId],
          ).catch(() => {});
        }
      }

      // 3. Apply credit ledger adjustment if needed
      const oldCreditCust = oldSale.payment === 'CREDIT' ? oldSale.customer_id : null;
      const newCreditCust = input.payment === 'CREDIT' ? (input.customerId ?? null) : null;
      if (oldCreditCust && oldCreditCust === newCreditCust) {
        const netDelta = totalPaise - oldSale.total_paise;
        if (netDelta !== 0) {
          await tx.runAsync(
            `INSERT INTO ledger_entry (id, customer_id, created_by, delta_paise, reason, ref_id, at)
             VALUES (?, ?, ?, ?, 'ADJUSTMENT', ?, ?);`,
            [generateUuid(), newCreditCust, editedBy, netDelta, input.saleId, now],
          );
        }
      } else {
        if (oldCreditCust && oldSale.total_paise !== 0) {
          await tx.runAsync(
            `INSERT INTO ledger_entry (id, customer_id, created_by, delta_paise, reason, ref_id, at)
             VALUES (?, ?, ?, ?, 'ADJUSTMENT', ?, ?);`,
            [generateUuid(), oldCreditCust, editedBy, -oldSale.total_paise, input.saleId, now],
          );
        }
        if (newCreditCust && totalPaise !== 0) {
          await tx.runAsync(
            `INSERT INTO ledger_entry (id, customer_id, created_by, delta_paise, reason, ref_id, at)
             VALUES (?, ?, ?, ?, 'CREDIT_SALE', ?, ?);`,
            [generateUuid(), newCreditCust, editedBy, totalPaise, input.saleId, now],
          );
        }
      }

      // 4. Update sale row in place & replace sale_item rows
      await tx.runAsync(
        `UPDATE sale SET customer_id = ?, payment = ?, total_paise = ? WHERE id = ?;`,
        [input.customerId ?? null, input.payment, totalPaise, input.saleId],
      );

      await tx.runAsync(`DELETE FROM sale_item WHERE sale_id = ?;`, [input.saleId]);
      for (const item of processedItems) {
        await tx.runAsync(
          `INSERT INTO sale_item (
             id, sale_id, product_id, qty_milli, unit_price_paise, line_total_paise,
             unit_id, unit_name, unit_factor_milli, base_qty_milli
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            item.id,
            input.saleId,
            item.productId,
            item.qtyMilli,
            item.unitPricePaise,
            item.lineTotalPaise,
            item.unitId,
            item.unitName,
            item.unitFactorMilli,
            item.baseQtyMilli,
          ],
        );
      }

      // 5. Mark Edited & Verified if edited by owner/verifier
      if (isOwnerEditingStaffBill) {
        await tx.runAsync(
          `INSERT INTO sale_review (sale_id, decision, reviewed_by, reviewed_at, note)
           VALUES (?, 'VERIFIED', ?, ?, 'Edited & Verified')
           ON CONFLICT(sale_id) DO UPDATE SET
             decision = 'VERIFIED',
             reviewed_by = excluded.reviewed_by,
             reviewed_at = excluded.reviewed_at,
             note = excluded.note;`,
          [input.saleId, editedBy, now],
        );
      }

      // 6. Enqueue single idempotent SALE_EDIT op
      const editPayload: SaleEditPayload = {
        sale_id: input.saleId,
        customer_id: input.customerId ?? null,
        payment: input.payment,
        total_paise: totalPaise,
        edited_at: now,
        items: processedItems.map((i) => ({
          id: i.id,
          sale_id: input.saleId,
          product_id: i.productId,
          qty_milli: i.qtyMilli,
          unit_price_paise: i.unitPricePaise,
          line_total_paise: i.lineTotalPaise,
          unit_id: i.unitId,
          unit_name: i.unitName,
          unit_factor_milli: i.unitFactorMilli,
          base_qty_milli: i.baseQtyMilli,
        })),
        review_id: isOwnerEditingStaffBill ? reviewId : undefined,
        mark_verified: isOwnerEditingStaffBill,
      };

      await tx.runAsync(
        `INSERT INTO outbox (op_id, type, payload, state, attempts, next_retry_at)
         VALUES (?, ?, ?, 'PENDING', 0, 0);`,
        [opId, OP_TYPES.SALE_EDIT, JSON.stringify(editPayload)],
      );
    });

    return {
      saleId: input.saleId,
      billNo: existingBillNo,
      totalPaise,
      opId,
      itemsCount: processedItems.length,
    };
  }
}

