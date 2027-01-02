import { AppDatabase } from '../db/database';
import { getIstDayStart, getIstDayEnd } from '@kirana/shared';
import { useSessionStore } from '../store/session.store';
import type { ProductWithStock } from '../db/repositories/interfaces/product.interface';

export interface TodaySummary {
  dateFormatted: string;
  startOfDayMs: number;
  endOfDayMs: number;
  salesTotalPaise: number;
  salesCount: number;
  cashSalesPaise: number;
  upiSalesPaise: number;
  creditSalesPaise: number;
  paymentsReceivedPaise: number;
  expensesTotalPaise: number;
  monthlyExpensesPaise: number;
  dailyItemsBoughtCount: number;
  dailyPurchasesPaise: number;
  monthlyItemsBoughtCount: number;
  monthlyPurchasesPaise: number;
  lowStockProducts: ProductWithStock[];
  lowStockCount: number;
}

/**
 * TodayService
 *
 * Implements business metrics aggregation for the Today screen (§FE-10).
 * Enforces §3 Rule 9 IST day boundaries:
 *   start = floor((ms + 19800000) / 86400000) * 86400000 - 19800000
 *
 * All raw queries execute strictly inside database repositories to uphold architectural invariants.
 */
export class TodayService {
  constructor(private db: AppDatabase) {}

  /**
   * Computes today's metrics for the specified timestamp (defaults to current time in IST).
   */
  async getTodaySummary(timestampMs: number = Date.now()): Promise<TodaySummary> {
    const startOfDayMs = getIstDayStart(timestampMs);
    const endOfDayMs = getIstDayEnd(timestampMs);
    const istNow = new Date(timestampMs + 19_800_000);
    const y = istNow.getUTCFullYear();
    const m = istNow.getUTCMonth();
    const startOfMonthMs = Date.UTC(y, m, 1, 0, 0, 0) - 19_800_000;
    const daysInMonth = new Date(y, m + 1, 0).getUTCDate();
    const endOfMonthMs = Date.UTC(y, m, daysInMonth, 23, 59, 59, 999) - 19_800_000;

    // Run parallel reads for maximum performance
    const [
      salesSummary,
      ledgerSummary,
      expensesTotalPaise,
      monthlyExpensesPaise,
      dailyPurchases,
      monthlyPurchases,
      lowStockProducts,
    ] = await Promise.all([
      this.db.sales.getSalesSummaryBetween(
        startOfDayMs,
        endOfDayMs,
        useSessionStore.getState().user?.role === 'OWNER'
          ? useSessionStore.getState().user?.id
          : undefined,
      ),
      this.db.ledger.getLedgerSummaryBetween(startOfDayMs, endOfDayMs),
      this.db.expenses.getTotalExpensesPaise(startOfDayMs, endOfDayMs),
      this.db.expenses.getTotalExpensesPaise(startOfMonthMs, endOfMonthMs),
      this.db.stockPurchases.getPurchaseStatsBetween(startOfDayMs, endOfDayMs),
      this.db.stockPurchases.getPurchaseStatsBetween(startOfMonthMs, endOfMonthMs),
      this.db.products.findAllWithStock(undefined, true),
    ]);

    const creditSalesPaise = Math.max(ledgerSummary.credit_given_paise, salesSummary.credit_paise);
    const extraDirectUdhaarPaise = Math.max(0, ledgerSummary.credit_given_paise - salesSummary.credit_paise);

    // Format IST date string (e.g. "Monday, 19 October 2026")
    const dateFormatted = new Date(startOfDayMs + 19_800_000).toLocaleDateString('en-IN', {
      timeZone: 'UTC', // Since we manually added IST offset
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });

    return {
      dateFormatted,
      startOfDayMs,
      endOfDayMs,
      salesTotalPaise: salesSummary.total_paise + extraDirectUdhaarPaise,
      salesCount: salesSummary.sales_count,
      cashSalesPaise: salesSummary.cash_paise,
      upiSalesPaise: salesSummary.upi_paise,
      creditSalesPaise,
      paymentsReceivedPaise: ledgerSummary.payments_received_paise,
      expensesTotalPaise,
      monthlyExpensesPaise,
      dailyItemsBoughtCount: dailyPurchases.items_count,
      dailyPurchasesPaise: dailyPurchases.total_paise,
      monthlyItemsBoughtCount: monthlyPurchases.items_count,
      monthlyPurchasesPaise: monthlyPurchases.total_paise,
      lowStockProducts,
      lowStockCount: lowStockProducts.length,
    };
  }

  /**
   * Computes monthly daily sales analytics for charting (§FE-10).
   * Year: full year (e.g. 2026), Month: 1-indexed (1 = Jan, 10 = Oct).
   */
  async getMonthlySalesAnalytics(
    year: number = new Date().getFullYear(),
    month: number = new Date().getMonth() + 1,
  ): Promise<MonthlySalesAnalytics> {
    // IST start and end of month timestamps
    const startOfMonthMs = Date.UTC(year, month - 1, 1, 0, 0, 0) - 19_800_000;
    const daysInMonth = new Date(year, month, 0).getDate();
    const endOfMonthMs = Date.UTC(year, month - 1, daysInMonth, 23, 59, 59, 999) - 19_800_000;

    const user = useSessionStore.getState().user;
    const ownerId = user?.role === 'OWNER' ? user.id : undefined;
    const [dataPoints, earliestActivityAt] = await Promise.all([
      this.db.sales.getDailySalesBetween(startOfMonthMs, endOfMonthMs, ownerId),
      this.db.sales.getEarliestActivityAt(),
    ]);
    const dayMap = new Map<number, { paise: number; count: number }>();
    dataPoints.forEach((dp) => {
      dayMap.set(dp.dayNumber, { paise: dp.total_paise, count: dp.count });
    });

    const monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December',
    ];
    const monthName = `${monthNames[month - 1]} ${year}`;

    // Start from the day the user joined / first recorded activity when viewing that month,
    // and cap the current month at today so future empty days are not plotted.
    const istOffsetMs = 19_800_000;
    const nowIst = new Date(Date.now() + istOffsetMs);
    const earliestIst = new Date((earliestActivityAt ?? Date.now()) + istOffsetMs);

    let startDay = 1;
    if (earliestIst.getUTCFullYear() === year && earliestIst.getUTCMonth() + 1 === month) {
      startDay = earliestIst.getUTCDate();
    }

    let endDay = daysInMonth;
    if (nowIst.getUTCFullYear() === year && nowIst.getUTCMonth() + 1 === month) {
      endDay = Math.min(daysInMonth, Math.max(startDay, nowIst.getUTCDate()));
    }
    if (startDay > endDay) {
      startDay = endDay;
    }

    const days: MonthDayPoint[] = [];
    let totalSalesPaise = 0;
    let totalBills = 0;
    let highestPaise = 0;
    let highestDay = startDay;

    for (let d = startDay; d <= endDay; d++) {
      const match = dayMap.get(d);
      const paise = match?.paise ?? 0;
      const count = match?.count ?? 0;
      totalSalesPaise += paise;
      totalBills += count;

      if (paise > highestPaise) {
        highestPaise = paise;
        highestDay = d;
      }

      days.push({
        day: d,
        dateStr: `${d} ${(monthNames[month - 1] ?? 'Month').substring(0, 3)}`,
        totalRupees: paise / 100,
        totalPaise: paise,
        billsCount: count,
      });
    }

    const totalSalesRupees = totalSalesPaise / 100;
    const dailyAverageRupees = days.length > 0 ? totalSalesRupees / days.length : 0;
    const highestDayRupees = highestPaise / 100;

    return {
      year,
      month,
      monthName,
      totalSalesRupees,
      totalBills,
      dailyAverageRupees,
      highestDayRupees,
      highestDayNumber: highestDay,
      days,
    };
  }

  /**
   * Returns daily collection cards for the last `daysCount` IST days (newest first).
   */
  async getRecentDayCollections(daysCount: number = 14): Promise<DayCollectionSummary[]> {
    const now = Date.now();
    const todayStart = getIstDayStart(now);
    const firstStart = todayStart - (daysCount - 1) * 86_400_000;
    const todayEnd = getIstDayEnd(now);

    const user = useSessionStore.getState().user;
    const ownerId = user?.role === 'OWNER' ? user.id : undefined;
    const rows = await this.db.sales.getDailySalesBetween(firstStart, todayEnd, ownerId);
    const byDateKey = new Map<string, { paise: number; count: number }>();
    for (const r of rows) {
      byDateKey.set(r.date, { paise: r.total_paise, count: r.count });
    }

    const result: DayCollectionSummary[] = [];
    for (let i = 0; i < daysCount; i++) {
      const startOfDayMs = todayStart - i * 86_400_000;
      const endOfDayMs = getIstDayEnd(startOfDayMs);
      const istDate = new Date(startOfDayMs + 19_800_000);
      const yyyy = istDate.getUTCFullYear();
      const mm = String(istDate.getUTCMonth() + 1).padStart(2, '0');
      const dd = String(istDate.getUTCDate()).padStart(2, '0');
      const dateKey = `${yyyy}-${mm}-${dd}`;
      const shortLabel = istDate.toLocaleDateString('en-IN', {
        timeZone: 'UTC',
        day: 'numeric',
        month: 'short',
      });
      const stats = byDateKey.get(dateKey);

      result.push({
        dateKey,
        shortLabel: i === 0 ? 'Today' : i === 1 ? 'Yesterday' : shortLabel,
        subLabel: shortLabel,
        startOfDayMs,
        endOfDayMs,
        totalPaise: stats?.paise ?? 0,
        billsCount: stats?.count ?? 0,
        isToday: i === 0,
      });
    }

    return result;
  }

  /**
   * Computes monthly Udhaar (credit given & collected) separately for a given month.
   */
  async getMonthlyUdhaarSummary(
    year: number = new Date().getFullYear(),
    month: number = new Date().getMonth() + 1,
  ): Promise<MonthlyUdhaarSummary> {
    const startOfMonthMs = Date.UTC(year, month - 1, 1, 0, 0, 0) - 19_800_000;
    const daysInMonth = new Date(year, month, 0).getDate();
    const endOfMonthMs = Date.UTC(year, month - 1, daysInMonth, 23, 59, 59, 999) - 19_800_000;

    const summary = await this.db.ledger.getLedgerSummaryBetween(startOfMonthMs, endOfMonthMs);
    const monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December',
    ];
    const monthName = `${monthNames[month - 1] ?? 'Month'} ${year}`;
    const udhaarGivenPaise = summary?.credit_given_paise ?? 0;
    const udhaarCollectedPaise = summary?.payments_received_paise ?? 0;

    return {
      year,
      month,
      monthName,
      udhaarGivenPaise,
      udhaarCollectedPaise,
      netUdhaarPaise: udhaarGivenPaise - udhaarCollectedPaise,
    };
  }
}

export interface DayCollectionSummary {
  dateKey: string;
  shortLabel: string;
  subLabel: string;
  startOfDayMs: number;
  endOfDayMs: number;
  totalPaise: number;
  billsCount: number;
  isToday: boolean;
}

export interface MonthlyUdhaarSummary {
  year: number;
  month: number;
  monthName: string;
  udhaarGivenPaise: number;
  udhaarCollectedPaise: number;
  netUdhaarPaise: number;
}

export interface MonthDayPoint {
  day: number;
  dateStr: string;
  totalRupees: number;
  totalPaise: number;
  billsCount: number;
}

export interface MonthlySalesAnalytics {
  year: number;
  month: number;
  monthName: string;
  totalSalesRupees: number;
  totalBills: number;
  dailyAverageRupees: number;
  highestDayRupees: number;
  highestDayNumber: number;
  days: MonthDayPoint[];
}
