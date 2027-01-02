import type { ISqliteDriver } from '../drivers/driver.interface';
import {
  istDay,
  istDayStartMs,
  istDayEndExclusiveMs,
  type AttendanceEventInput,
} from '@kirana/shared';

export type RollupKind = 'SALES' | 'PRODUCT' | 'CUSTOMER' | 'SUPPLIER';

export interface DailySalesRollupRow {
  day: number;
  payment: string;
  bills: number;
  revenue_paise: number;
  cost_paise: number;
  cost_missing_bills: number;
  unverified_paise: number;
}

export interface DailyProductRollupRow {
  day: number;
  product_id: string;
  base_qty_milli: number;
  revenue_paise: number;
  cost_paise: number;
}

export interface DailyCustomerRollupRow {
  day: number;
  customer_id: string;
  bills: number;
  bought_paise: number;
  credit_paise: number;
  payments_paise: number;
}

export interface DailySupplierRollupRow {
  day: number;
  supplier_id: string;
  purchased_paise: number;
  paid_paise: number;
}

export class AnalyticsRepository {
  constructor(private driver: ISqliteDriver) {}

  async markDirty(kind: RollupKind, day: number): Promise<void> {
    await this.driver.runAsync(
      `INSERT OR IGNORE INTO rollup_dirty (kind, day) VALUES (?, ?);`,
      [kind, day],
    );
  }

  async markDirtyForTimestamp(kinds: RollupKind[], ms: number): Promise<void> {
    const day = istDay(ms);
    for (const kind of kinds) {
      await this.markDirty(kind, day);
    }
  }

  /**
   * Rebuilds up to `limitDays` dirty (kind, day) entries atomically per day.
   * Returns the number of dirty entries processed.
   */
  async rebuildDirtyDays(limitDays: number = 60): Promise<number> {
    const dirty = await this.driver.getAllAsync<{ kind: RollupKind; day: number }>(
      `SELECT kind, day FROM rollup_dirty ORDER BY day DESC LIMIT ?;`,
      [limitDays],
    );
    if (dirty.length === 0) return 0;

    for (const entry of dirty) {
      await this.rebuildOneDay(entry.kind, entry.day);
    }
    return dirty.length;
  }

  /**
   * Marks all historical active days across sales, ledger, purchases, and supplier payments dirty,
   * then rebuilds them in chunks, reporting progress [0..100].
   */
  async rebuildAll(onProgress?: (pct: number) => void): Promise<number> {
    const daySet = new Map<RollupKind, Set<number>>([
      ['SALES', new Set()],
      ['PRODUCT', new Set()],
      ['CUSTOMER', new Set()],
      ['SUPPLIER', new Set()],
    ]);

    const saleDays = await this.driver.getAllAsync<{ day: number }>(
      `SELECT DISTINCT CAST((sold_at + 19800000) / 86400000 AS INTEGER) AS day FROM sale;`,
    );
    for (const r of saleDays) {
      daySet.get('SALES')!.add(r.day);
      daySet.get('PRODUCT')!.add(r.day);
      daySet.get('CUSTOMER')!.add(r.day);
    }

    const ledgerDays = await this.driver.getAllAsync<{ day: number }>(
      `SELECT DISTINCT CAST((at + 19800000) / 86400000 AS INTEGER) AS day FROM ledger_entry;`,
    );
    for (const r of ledgerDays) {
      daySet.get('CUSTOMER')!.add(r.day);
    }

    const purchaseDays = await this.driver
      .getAllAsync<{ day: number }>(
        `SELECT DISTINCT CAST((purchased_at + 19800000) / 86400000 AS INTEGER) AS day FROM purchase;`,
      )
      .catch(() => []);
    for (const r of purchaseDays) {
      daySet.get('SUPPLIER')!.add(r.day);
    }

    const supPayDays = await this.driver
      .getAllAsync<{ day: number }>(
        `SELECT DISTINCT CAST((paid_at + 19800000) / 86400000 AS INTEGER) AS day FROM supplier_payment;`,
      )
      .catch(() => []);
    for (const r of supPayDays) {
      daySet.get('SUPPLIER')!.add(r.day);
    }

    await this.driver.execAsync(`
      DELETE FROM daily_sales_rollup;
      DELETE FROM daily_product_rollup;
      DELETE FROM daily_customer_rollup;
      DELETE FROM daily_supplier_rollup;
      DELETE FROM rollup_dirty;
    `);

    const tasks: Array<{ kind: RollupKind; day: number }> = [];
    for (const [kind, set] of daySet.entries()) {
      for (const day of set) {
        tasks.push({ kind, day });
      }
    }

    const total = tasks.length;
    if (total === 0) {
      onProgress?.(100);
      return 0;
    }

    for (let i = 0; i < total; i++) {
      const t = tasks[i]!;
      await this.rebuildOneDay(t.kind, t.day);
      if (onProgress && (i % 5 === 0 || i === total - 1)) {
        onProgress(Math.round(((i + 1) / total) * 100));
      }
    }
    return total;
  }

  private async rebuildOneDay(kind: RollupKind, day: number): Promise<void> {
    const startMs = istDayStartMs(day);
    const endMs = istDayEndExclusiveMs(day);

    await this.driver.withExclusiveTransaction(async (tx) => {
      if (kind === 'SALES') {
        await tx.runAsync(`DELETE FROM daily_sales_rollup WHERE day = ?;`, [day]);
        await tx.runAsync(
          `INSERT INTO daily_sales_rollup (
             day, payment, bills, revenue_paise, cost_paise, cost_missing_bills, unverified_paise
           )
           SELECT
             ?,
             s.payment,
             COUNT(DISTINCT s.id),
             COALESCE(SUM(s.total_paise), 0),
             COALESCE((
               SELECT SUM(CAST(ROUND((COALESCE(si.base_qty_milli, si.qty_milli) * sic.unit_cost_paise) / 1000.0) AS INTEGER))
               FROM sale s2
               JOIN sale_item si ON si.sale_id = s2.id
               JOIN sale_item_cost sic ON sic.sale_item_id = si.id
               LEFT JOIN sale_review sr2 ON sr2.sale_id = s2.id
               WHERE s2.sold_at >= ? AND s2.sold_at < ?
                 AND s2.payment = s.payment
                 AND COALESCE(sr2.decision, '') != 'VOIDED'
             ), 0),
             COUNT(DISTINCT CASE
               WHEN EXISTS (
                 SELECT 1 FROM sale_item si2
                 LEFT JOIN sale_item_cost sic2 ON sic2.sale_item_id = si2.id
                 WHERE si2.sale_id = s.id AND sic2.id IS NULL
               ) THEN s.id
             END),
             COALESCE(SUM(CASE
               WHEN sr.sale_id IS NULL THEN s.total_paise ELSE 0
             END), 0)
           FROM sale s
           LEFT JOIN sale_review sr ON sr.sale_id = s.id
           WHERE s.sold_at >= ? AND s.sold_at < ?
             AND COALESCE(sr.decision, '') != 'VOIDED'
           GROUP BY s.payment;`,
          [day, startMs, endMs, startMs, endMs],
        );
      } else if (kind === 'PRODUCT') {
        await tx.runAsync(`DELETE FROM daily_product_rollup WHERE day = ?;`, [day]);
        await tx.runAsync(
          `INSERT INTO daily_product_rollup (day, product_id, base_qty_milli, revenue_paise, cost_paise)
           SELECT
             ?,
             si.product_id,
             COALESCE(SUM(COALESCE(si.base_qty_milli, si.qty_milli)), 0),
             COALESCE(SUM(si.line_total_paise), 0),
             COALESCE(SUM(
               CASE WHEN sic.unit_cost_paise IS NOT NULL
                 THEN CAST(ROUND((COALESCE(si.base_qty_milli, si.qty_milli) * sic.unit_cost_paise) / 1000.0) AS INTEGER)
                 ELSE 0
               END
             ), 0)
           FROM sale s
           JOIN sale_item si ON si.sale_id = s.id
           LEFT JOIN sale_item_cost sic ON sic.sale_item_id = si.id
           LEFT JOIN sale_review sr ON sr.sale_id = s.id
           WHERE s.sold_at >= ? AND s.sold_at < ?
             AND COALESCE(sr.decision, '') != 'VOIDED'
           GROUP BY si.product_id;`,
          [day, startMs, endMs],
        );
      } else if (kind === 'CUSTOMER') {
        await tx.runAsync(`DELETE FROM daily_customer_rollup WHERE day = ?;`, [day]);
        await tx.runAsync(
          `INSERT INTO daily_customer_rollup (day, customer_id, bills, bought_paise, credit_paise, payments_paise)
           SELECT
             ?,
             cid,
             COALESCE(SUM(bills), 0),
             COALESCE(SUM(bought_paise), 0),
             COALESCE(SUM(credit_paise), 0),
             COALESCE(SUM(payments_paise), 0)
           FROM (
             SELECT
               s.customer_id AS cid,
               COUNT(*) AS bills,
               COALESCE(SUM(s.total_paise), 0) AS bought_paise,
               0 AS credit_paise,
               0 AS payments_paise
             FROM sale s
             LEFT JOIN sale_review sr ON sr.sale_id = s.id
             WHERE s.customer_id IS NOT NULL
               AND s.sold_at >= ? AND s.sold_at < ?
               AND COALESCE(sr.decision, '') != 'VOIDED'
             GROUP BY s.customer_id
             UNION ALL
             SELECT
               le.customer_id AS cid,
               0 AS bills,
               0 AS bought_paise,
               COALESCE(SUM(CASE WHEN le.reason != 'PAYMENT' THEN le.delta_paise ELSE 0 END), 0) AS credit_paise,
               COALESCE(SUM(CASE WHEN le.reason = 'PAYMENT' THEN -le.delta_paise ELSE 0 END), 0) AS payments_paise
             FROM ledger_entry le
             WHERE le.at >= ? AND le.at < ?
             GROUP BY le.customer_id
           )
           GROUP BY cid;`,
          [day, startMs, endMs, startMs, endMs],
        );
      } else if (kind === 'SUPPLIER') {
        await tx.runAsync(`DELETE FROM daily_supplier_rollup WHERE day = ?;`, [day]);
        await tx.runAsync(
          `INSERT INTO daily_supplier_rollup (day, supplier_id, purchased_paise, paid_paise)
           SELECT
             ?,
             sid,
             COALESCE(SUM(purchased_paise), 0),
             COALESCE(SUM(paid_paise), 0)
           FROM (
             SELECT supplier_id AS sid, COALESCE(SUM(total_paise), 0) AS purchased_paise, 0 AS paid_paise
             FROM purchase
             WHERE purchased_at >= ? AND purchased_at < ?
             GROUP BY supplier_id
             UNION ALL
             SELECT supplier_id AS sid, 0 AS purchased_paise, COALESCE(SUM(amount_paise), 0) AS paid_paise
             FROM supplier_payment
             WHERE paid_at >= ? AND paid_at < ?
             GROUP BY supplier_id
           )
           GROUP BY sid;`,
          [day, startMs, endMs, startMs, endMs],
        );
      }

      await tx.runAsync(`DELETE FROM rollup_dirty WHERE kind = ? AND day = ?;`, [kind, day]);
    });
  }

  // ==========================================
  // ATTENDANCE QUERIES
  // ==========================================

  async recordAttendanceEvent(ev: {
    id: string;
    userId: string;
    workDate: string;
    kind: 'CHECK_IN' | 'CHECK_OUT' | 'MARK';
    status?: 'PRESENT' | 'ABSENT' | 'HALF_DAY' | 'LEAVE' | 'OFF' | null;
    at: number;
    skewSeconds?: number | null;
    markedBy: string;
    note?: string | null;
  }): Promise<void> {
    await this.driver.runAsync(
      `INSERT INTO attendance_event (id, user_id, work_date, kind, status, at, skew_seconds, marked_by, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         status = excluded.status,
         at = excluded.at,
         skew_seconds = excluded.skew_seconds,
         note = excluded.note;`,
      [
        ev.id,
        ev.userId,
        ev.workDate,
        ev.kind,
        ev.status ?? null,
        ev.at,
        ev.skewSeconds ?? null,
        ev.markedBy,
        ev.note ?? null,
      ],
    );
  }

  async getAttendanceEventsForMonth(
    year: number,
    month: number,
    userId?: string,
  ): Promise<AttendanceEventInput[]> {
    const prefix = `${year}-${String(month).padStart(2, '0')}-%`;
    const rows = await this.driver.getAllAsync<{
      id: string;
      user_id: string;
      kind: 'CHECK_IN' | 'CHECK_OUT' | 'MARK';
      status: 'PRESENT' | 'ABSENT' | 'HALF_DAY' | 'LEAVE' | 'OFF' | null;
      at: number;
      skew_seconds: number | null;
      note: string | null;
    }>(
      userId
        ? `SELECT id, user_id, kind, status, at, skew_seconds, note
           FROM attendance_event
           WHERE work_date LIKE ? AND user_id = ?
           ORDER BY at ASC;`
        : `SELECT id, user_id, kind, status, at, skew_seconds, note
           FROM attendance_event
           WHERE work_date LIKE ?
           ORDER BY at ASC;`,
      userId ? [prefix, userId] : [prefix],
    );
    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      kind: r.kind,
      status: r.status,
      at: r.at,
      skewSeconds: r.skew_seconds,
      note: r.note,
    }));
  }

  async getStaffDirectory(): Promise<Array<{ id: string; name: string; role: string }>> {
    const rows = await this.driver
      .getAllAsync<{ id: string; name: string | null; display_name: string | null; role: string }>(
        `SELECT id, name, display_name, role FROM user_directory WHERE active = 1 ORDER BY name ASC;`,
      )
      .catch(() => []);
    return rows
      .filter((r) => r.role !== 'OWNER')
      .map((r) => ({
        id: r.id,
        name: r.display_name || r.name || 'Staff',
        role: r.role,
      }));
  }
}
