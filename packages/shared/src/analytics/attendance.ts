import type {
  AttendanceDayCode,
  AttendanceDayResult,
  AttendanceEventInput,
  AttendanceSheet,
  AttendanceStaffRow,
} from './types.js';
import { istDateStringFromDay, istDay } from './time.js';
import { calcBasisPoints } from './metrics.js';

const STATUS_TO_CODE: Record<NonNullable<AttendanceEventInput['status']>, AttendanceDayCode> = {
  PRESENT: 'P',
  ABSENT: 'A',
  HALF_DAY: 'H',
  LEAVE: 'L',
  OFF: 'O',
};

/**
 * Pure attendance derivation for one person on one IST date:
 * 1. If any MARK exists, the latest MARK wins.
 * 2. Otherwise, if any CHECK_IN exists, the day is Present ('P').
 *    Worked time = first CHECK_IN to last CHECK_OUT (or missingCheckOut = true).
 * 3. Otherwise, Not marked ('-').
 */
export function deriveAttendanceDay(
  dateStr: string,
  events: AttendanceEventInput[],
): AttendanceDayResult {
  const sorted = [...events].sort((a, b) => a.at - b.at);
  const timeDiffers = sorted.some((e) => Math.abs(e.skewSeconds ?? 0) > 600);

  const marks = sorted.filter((e) => e.kind === 'MARK' && e.status);
  const checkIns = sorted.filter((e) => e.kind === 'CHECK_IN');
  const checkOuts = sorted.filter((e) => e.kind === 'CHECK_OUT');

  const firstCheckInAt = checkIns[0]?.at ?? null;
  const lastCheckOutAt = checkOuts.length > 0 ? checkOuts[checkOuts.length - 1]!.at : null;
  const missingCheckOut = firstCheckInAt !== null && (lastCheckOutAt === null || lastCheckOutAt < firstCheckInAt);
  const workedMinutes =
    firstCheckInAt !== null && lastCheckOutAt !== null && lastCheckOutAt >= firstCheckInAt
      ? Math.floor((lastCheckOutAt - firstCheckInAt) / 60_000)
      : 0;

  if (marks.length > 0) {
    const latestMark = marks[marks.length - 1]!;
    return {
      dateStr,
      code: STATUS_TO_CODE[latestMark.status!],
      firstCheckInAt,
      lastCheckOutAt,
      missingCheckOut,
      workedMinutes,
      timeDiffers,
      note: latestMark.note ?? null,
    };
  }

  if (checkIns.length > 0) {
    return {
      dateStr,
      code: 'P',
      firstCheckInAt,
      lastCheckOutAt,
      missingCheckOut,
      workedMinutes,
      timeDiffers,
      note: checkIns[checkIns.length - 1]?.note ?? null,
    };
  }

  return {
    dateStr,
    code: '-',
    firstCheckInAt: null,
    lastCheckOutAt: null,
    missingCheckOut: false,
    workedMinutes: 0,
    timeDiffers: false,
    note: null,
  };
}

/**
 * Builds the full monthly attendance sheet for a list of staff members.
 * Half days count as 0.5 (5 tenths).
 */
export function buildAttendanceSheet(params: {
  year: number;
  month: number; // 1-12
  staff: Array<{ id: string; name: string; role: string }>;
  events: AttendanceEventInput[];
}): AttendanceSheet {
  const { year, month, staff, events } = params;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const firstDayMs = Date.UTC(year, month - 1, 1, 0, 0, 0) - 19_800_000;
  const firstIstDay = istDay(firstDayMs);

  // Group events by `${userId}:${dateStr}`
  const byUserDate = new Map<string, AttendanceEventInput[]>();
  for (const ev of events) {
    const dateStr = istDateStringFromDay(istDay(ev.at));
    const key = `${ev.userId}:${dateStr}`;
    const list = byUserDate.get(key) ?? [];
    list.push(ev);
    byUserDate.set(key, list);
  }

  const presentPerDay = Array.from({ length: daysInMonth }, () => 0);

  const rows: AttendanceStaffRow[] = staff.map((s) => {
    const days: AttendanceDayResult[] = [];
    let presentTenths = 0;
    let absentCount = 0;
    let markedWorkingCount = 0;

    for (let i = 0; i < daysInMonth; i++) {
      const dateStr = istDateStringFromDay(firstIstDay + i);
      const dayEvents = byUserDate.get(`${s.id}:${dateStr}`) ?? [];
      const res = deriveAttendanceDay(dateStr, dayEvents);
      days.push(res);

      if (res.code === 'P') {
        presentTenths += 10;
        markedWorkingCount += 1;
        presentPerDay[i] = (presentPerDay[i] ?? 0) + 1;
      } else if (res.code === 'H') {
        presentTenths += 5;
        markedWorkingCount += 1;
        presentPerDay[i] = (presentPerDay[i] ?? 0) + 1;
      } else if (res.code === 'A') {
        absentCount += 1;
        markedWorkingCount += 1;
      } else if (res.code === 'L') {
        markedWorkingCount += 1;
      }
    }

    // presentTenths / (markedWorkingCount * 10) -> basis points
    const attendanceBps =
      markedWorkingCount > 0
        ? calcBasisPoints(presentTenths, markedWorkingCount * 10)
        : 0;

    return {
      userId: s.id,
      name: s.name,
      role: s.role,
      days,
      presentTenths,
      absentCount,
      markedWorkingCount,
      attendanceBps,
    };
  });

  return {
    year,
    month,
    daysInMonth,
    rows,
    presentPerDay,
  };
}
