import type { AgingBuckets, ChartBucket, ChartModel, ChartSeries, ChartUnit, ReconCheck } from './types.js';
import { istDay } from './time.js';

/**
 * Integer half-up division returning basis points (10000 = 100.00%).
 */
export function calcBasisPoints(numerator: number, denominator: number): number {
  if (denominator <= 0 || numerator <= 0) return 0;
  return Math.floor((numerator * 10000 + Math.floor(denominator / 2)) / denominator);
}

/**
 * Builds a ChartModel validating that every series matches bucket length.
 */
export function buildChartModel(params: {
  unit: ChartUnit;
  buckets: ChartBucket[];
  series: ChartSeries[];
  kind?: 'heat';
}): ChartModel {
  const len = params.buckets.length;
  return {
    unit: params.unit,
    buckets: params.buckets,
    series: params.series.map((s) => ({
      ...s,
      values:
        s.values.length === len
          ? s.values
          : Array.from({ length: len }, (_, i) => s.values[i] ?? 0),
    })),
    ...(params.kind ? { kind: params.kind } : {}),
  };
}

/**
 * Customer udhaar identity:
 * Opening due + credit taken (net of void reversals) - payments (+ adjustments) = Closing due
 */
export function verifyCustomerLedgerRecon(params: {
  openingDuePaise: number;
  creditNetPaise: number;
  paymentsPaise: number;
  adjustmentsPaise?: number;
  closingDuePaise: number;
}): ReconCheck {
  const expected =
    params.openingDuePaise +
    params.creditNetPaise -
    params.paymentsPaise +
    (params.adjustmentsPaise ?? 0);
  const ok = expected === params.closingDuePaise;
  return {
    label: 'Opening + Udhaar - Paid = Closing due',
    ok,
    expectedPaise: expected,
    actualPaise: params.closingDuePaise,
  };
}

/**
 * Customer bills identity:
 * Total bought = Paid at counter + Credit on those bills
 */
export function verifyCustomerBillsRecon(params: {
  totalBoughtPaise: number;
  paidAtCounterPaise: number;
  creditOnBillsPaise: number;
}): ReconCheck {
  const expected = params.paidAtCounterPaise + params.creditOnBillsPaise;
  return {
    label: 'Total bought = Paid at counter + Credit on bills',
    ok: expected === params.totalBoughtPaise,
    expectedPaise: expected,
    actualPaise: params.totalBoughtPaise,
  };
}

/**
 * Supplier payable identity:
 * Opening payable + Purchased - Paid = Rest to pay
 */
export function verifySupplierRecon(params: {
  openingPayablePaise: number;
  purchasedPaise: number;
  paidPaise: number;
  closingPayablePaise: number;
}): ReconCheck {
  const expected = params.openingPayablePaise + params.purchasedPaise - params.paidPaise;
  return {
    label: 'Opening + Purchased - Paid = Rest to pay',
    ok: expected === params.closingPayablePaise,
    expectedPaise: expected,
    actualPaise: params.closingPayablePaise,
  };
}

export interface FifoLedgerRow {
  deltaPaise: number; // positive for credit, negative for payment/void reversal
  reason: string;
  at: number;
}

/**
 * FIFO Udhaar Aging:
 * Payments consume the oldest open credit first.
 * Void reversals / negative adjustments also reduce open credits from oldest (or matching).
 */
export function agingFifo(entries: FifoLedgerRow[], asOfMs: number): AgingBuckets {
  const sorted = [...entries].sort((a, b) => a.at - b.at);
  const openCredits: Array<{ at: number; remainingPaise: number }> = [];

  for (const e of sorted) {
    if (e.deltaPaise > 0) {
      openCredits.push({ at: e.at, remainingPaise: e.deltaPaise });
    } else if (e.deltaPaise < 0) {
      let toConsume = -e.deltaPaise;
      for (const lot of openCredits) {
        if (toConsume <= 0) break;
        if (lot.remainingPaise <= 0) continue;
        const used = Math.min(lot.remainingPaise, toConsume);
        lot.remainingPaise -= used;
        toConsume -= used;
      }
    }
  }

  const asOfDay = istDay(asOfMs);
  let d0_30Paise = 0;
  let d31_60Paise = 0;
  let d61_90Paise = 0;
  let d90PlusPaise = 0;
  let oldestDays = 0;

  for (const lot of openCredits) {
    if (lot.remainingPaise <= 0) continue;
    const ageDays = Math.max(0, asOfDay - istDay(lot.at));
    if (ageDays > oldestDays) oldestDays = ageDays;
    if (ageDays <= 30) d0_30Paise += lot.remainingPaise;
    else if (ageDays <= 60) d31_60Paise += lot.remainingPaise;
    else if (ageDays <= 90) d61_90Paise += lot.remainingPaise;
    else d90PlusPaise += lot.remainingPaise;
  }

  return { d0_30Paise, d31_60Paise, d61_90Paise, d90PlusPaise, oldestDays };
}

/**
 * ABC Classification:
 * A = products making up the first 80% of cumulative profit (or revenue)
 * B = next 15% (up to 95%)
 * C = remaining 5%
 */
export function abcClass<T extends { id: string; profitPaise: number }>(
  items: T[],
): Map<string, 'A' | 'B' | 'C'> {
  const result = new Map<string, 'A' | 'B' | 'C'>();
  const positives = [...items]
    .filter((i) => i.profitPaise > 0)
    .sort((a, b) => b.profitPaise - a.profitPaise);

  const totalProfit = positives.reduce((s, i) => s + i.profitPaise, 0);
  if (totalProfit <= 0) {
    for (const item of items) result.set(item.id, 'C');
    return result;
  }

  let cumulative = 0;
  for (const item of positives) {
    const prevBps = calcBasisPoints(cumulative, totalProfit);
    cumulative += item.profitPaise;
    if (prevBps < 8000) result.set(item.id, 'A');
    else if (prevBps < 9500) result.set(item.id, 'B');
    else result.set(item.id, 'C');
  }
  for (const item of items) {
    if (!result.has(item.id)) result.set(item.id, 'C');
  }
  return result;
}

/**
 * Days of cover = current stock / average daily base sales (28-day window).
 * Returns whole integer days, or null if avgDailySoldMilli <= 0.
 */
export function daysOfCover(stockMilli: number, sold28DaysMilli: number): number | null {
  if (sold28DaysMilli <= 0) return null;
  if (stockMilli <= 0) return 0;
  // floor((stockMilli * 28) / sold28DaysMilli)
  return Math.floor((stockMilli * 28) / sold28DaysMilli);
}

/**
 * Reorder suggestion in base milli-units:
 * (targetCoverDays * avgDailySales - stock), rounded UP to packFactorMilli.
 */
export function reorderQty(params: {
  stockMilli: number;
  sold28DaysMilli: number;
  targetCoverDays: number;
  packFactorMilli?: number;
}): number {
  const { stockMilli, sold28DaysMilli, targetCoverDays, packFactorMilli = 1000 } = params;
  if (sold28DaysMilli <= 0 || targetCoverDays <= 0) return 0;
  const targetMilli = Math.ceil((sold28DaysMilli * targetCoverDays) / 28);
  const deficitMilli = targetMilli - Math.max(0, stockMilli);
  if (deficitMilli <= 0) return 0;
  const step = packFactorMilli > 0 ? packFactorMilli : 1000;
  return Math.ceil(deficitMilli / step) * step;
}
