export type ChartUnit = 'paise' | 'count' | 'qty';

export interface ChartBucket {
  key: string;
  label: string;
  fromMs: number;
  toMs: number;
}

export interface ChartSeries {
  id: string;
  label: string;
  type: 'bar' | 'line';
  values: number[];
}

export interface ChartModel {
  unit: ChartUnit;
  buckets: ChartBucket[];
  series: ChartSeries[];
  kind?: 'heat';
}

export interface Kpi {
  id: string;
  label: string;
  valueText: string;
  subText?: string;
  tone?: 'default' | 'positive' | 'warning' | 'danger';
}

export interface ReconCheck {
  label: string;
  ok: boolean;
  expectedPaise?: number;
  actualPaise?: number;
}

export interface AgingBuckets {
  d0_30Paise: number;
  d31_60Paise: number;
  d61_90Paise: number;
  d90PlusPaise: number;
  oldestDays: number;
}

export type AttendanceDayCode = 'P' | 'A' | 'H' | 'L' | 'O' | '-';

export interface AttendanceEventInput {
  id: string;
  userId: string;
  kind: 'CHECK_IN' | 'CHECK_OUT' | 'MARK';
  status?: 'PRESENT' | 'ABSENT' | 'HALF_DAY' | 'LEAVE' | 'OFF' | null;
  at: number;
  skewSeconds?: number | null;
  note?: string | null;
}

export interface AttendanceDayResult {
  dateStr: string; // YYYY-MM-DD (IST)
  code: AttendanceDayCode;
  firstCheckInAt: number | null;
  lastCheckOutAt: number | null;
  missingCheckOut: boolean;
  workedMinutes: number;
  timeDiffers: boolean;
  note: string | null;
}

export interface AttendanceStaffRow {
  userId: string;
  name: string;
  role: string;
  days: AttendanceDayResult[];
  presentTenths: number; // e.g. 10.5 days -> 105 (integer tenths, zero floats)
  absentCount: number;
  markedWorkingCount: number;
  attendanceBps: number; // percentage in basis points (10000 = 100.00%)
}

export interface AttendanceSheet {
  year: number;
  month: number; // 1-12
  daysInMonth: number;
  rows: AttendanceStaffRow[];
  presentPerDay: number[]; // length = daysInMonth
}
