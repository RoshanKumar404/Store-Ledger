import type { ChartBucket } from './types.js';

export const IST_OFFSET_MS = 19_800_000;
export const MS_PER_DAY = 86_400_000;

const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/**
 * Converts epoch ms to IST day number: floor((ms + 19_800_000) / 86_400_000).
 */
export function istDay(ms: number): number {
  return Math.floor((ms + IST_OFFSET_MS) / MS_PER_DAY);
}

/**
 * Returns 00:00:00.000 IST epoch ms for an IST day number.
 */
export function istDayStartMs(day: number): number {
  return day * MS_PER_DAY - IST_OFFSET_MS;
}

/**
 * Returns exclusive end (next day 00:00:00.000 IST) for an IST day number.
 */
export function istDayEndExclusiveMs(day: number): number {
  return (day + 1) * MS_PER_DAY - IST_OFFSET_MS;
}

/**
 * Returns { year, month (1-12), day (1-31) } in IST for an IST day number.
 */
export function istDatePartsFromDay(day: number): { year: number; month: number; dayOfMonth: number } {
  const d = new Date(day * MS_PER_DAY);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    dayOfMonth: d.getUTCDate(),
  };
}

/**
 * Formats an IST day number as YYYY-MM-DD.
 */
export function istDateStringFromDay(day: number): string {
  const { year, month, dayOfMonth } = istDatePartsFromDay(day);
  return `${year}-${String(month).padStart(2, '0')}-${String(dayOfMonth).padStart(2, '0')}`;
}

/**
 * Auto-buckets an inclusive [fromMs, toMs] range in IST:
 * - <= 31 days: daily
 * - <= 92 days: weekly (Monday start, IST)
 * - <= 3 years (1096 days): monthly
 * - otherwise: quarterly
 * Never returns more than 60 buckets.
 */
export function bucketRange(fromMs: number, toMs: number): ChartBucket[] {
  const startDay = istDay(fromMs);
  const endDay = istDay(toMs);
  if (endDay < startDay) return [];

  const spanDays = endDay - startDay + 1;
  const buckets: ChartBucket[] = [];

  if (spanDays <= 31) {
    for (let d = startDay; d <= endDay; d++) {
      const { month, dayOfMonth } = istDatePartsFromDay(d);
      buckets.push({
        key: istDateStringFromDay(d),
        label: `${dayOfMonth} ${SHORT_MONTHS[month - 1]}`,
        fromMs: istDayStartMs(d),
        toMs: istDayEndExclusiveMs(d),
      });
    }
    return buckets.slice(0, 60);
  }

  if (spanDays <= 92) {
    // Monday-start weeks in IST. Epoch day 0 (1970-01-01) was Thursday (dow=3 if Mon=0).
    const mondayOf = (d: number) => {
      const dow = (((d + 3) % 7) + 7) % 7; // 0 = Monday ... 6 = Sunday
      return d - dow;
    };
    let wStart = mondayOf(startDay);
    while (wStart <= endDay && buckets.length < 60) {
      const wEnd = Math.min(wStart + 6, endDay);
      const clampStart = Math.max(wStart, startDay);
      const sParts = istDatePartsFromDay(clampStart);
      const eParts = istDatePartsFromDay(wEnd);
      const label =
        sParts.month === eParts.month
          ? `${sParts.dayOfMonth}-${eParts.dayOfMonth}`
          : `${sParts.dayOfMonth} ${SHORT_MONTHS[sParts.month - 1]}`;
      buckets.push({
        key: `${istDateStringFromDay(clampStart)}..${istDateStringFromDay(wEnd)}`,
        label,
        fromMs: istDayStartMs(clampStart),
        toMs: istDayEndExclusiveMs(wEnd),
      });
      wStart += 7;
    }
    return buckets;
  }

  const startParts = istDatePartsFromDay(startDay);
  const endParts = istDatePartsFromDay(endDay);

  if (spanDays <= 1096) {
    let y = startParts.year;
    let m = startParts.month;
    while ((y < endParts.year || (y === endParts.year && m <= endParts.month)) && buckets.length < 60) {
      const mStartMs = Date.UTC(y, m - 1, 1, 0, 0, 0) - IST_OFFSET_MS;
      const daysInM = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const mEndMs = Date.UTC(y, m - 1, daysInM, 23, 59, 59, 999) + 1 - IST_OFFSET_MS;
      buckets.push({
        key: `${y}-${String(m).padStart(2, '0')}`,
        label: `${SHORT_MONTHS[m - 1]} ${String(y).slice(2)}`,
        fromMs: Math.max(mStartMs, istDayStartMs(startDay)),
        toMs: Math.min(mEndMs, istDayEndExclusiveMs(endDay)),
      });
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
    return buckets;
  }

  // Quarterly
  let y = startParts.year;
  let q = Math.floor((startParts.month - 1) / 3); // 0..3
  const endQ = Math.floor((endParts.month - 1) / 3);
  while ((y < endParts.year || (y === endParts.year && q <= endQ)) && buckets.length < 60) {
    const startM = q * 3 + 1;
    const endM = startM + 2;
    const qStartMs = Date.UTC(y, startM - 1, 1, 0, 0, 0) - IST_OFFSET_MS;
    const daysInEndM = new Date(Date.UTC(y, endM, 0)).getUTCDate();
    const qEndMs = Date.UTC(y, endM - 1, daysInEndM, 23, 59, 59, 999) + 1 - IST_OFFSET_MS;
    buckets.push({
      key: `${y}-Q${q + 1}`,
      label: `Q${q + 1} '${String(y).slice(2)}`,
      fromMs: Math.max(qStartMs, istDayStartMs(startDay)),
      toMs: Math.min(qEndMs, istDayEndExclusiveMs(endDay)),
    });
    q += 1;
    if (q > 3) {
      q = 0;
      y += 1;
    }
  }
  return buckets;
}
