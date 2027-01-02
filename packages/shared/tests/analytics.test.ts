import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  istDay,
  istDateStringFromDay,
  bucketRange,
  verifyCustomerLedgerRecon,
  verifyCustomerBillsRecon,
  verifySupplierRecon,
  agingFifo,
  abcClass,
  daysOfCover,
  reorderQty,
  deriveAttendanceDay,
  buildAttendanceSheet,
  AttendanceEventPayloadSchema,
} from '../src/index.js';

describe('Shared Analytics & Attendance (SH-A1)', () => {
  it('istDay places 23:59:59 IST and 00:00:00 IST on adjacent days', () => {
    // 2026-12-31 23:59:59 IST = 2026-12-31T18:29:59Z
    const beforeMidnight = Date.parse('2026-12-31T18:29:59.000Z');
    // 2027-01-01 00:00:00 IST = 2026-12-31T18:30:00Z
    const atMidnight = Date.parse('2026-12-31T18:30:00.000Z');

    assert.equal(istDateStringFromDay(istDay(beforeMidnight)), '2026-12-31');
    assert.equal(istDateStringFromDay(istDay(atMidnight)), '2027-01-01');
    assert.equal(istDay(atMidnight) - istDay(beforeMidnight), 1);
  });

  it('bucketRange picks daily (<=31d), weekly (<=92d), monthly (<=3y), quarterly (>3y) and caps at 60', () => {
    const start = Date.parse('2026-12-01T00:00:00+05:30');
    const day31 = Date.parse('2026-12-31T23:59:59+05:30');
    const daily = bucketRange(start, day31);
    assert.equal(daily.length, 31);

    const day90 = Date.parse('2027-02-28T23:59:59+05:30');
    const weekly = bucketRange(start, day90);
    assert.ok(weekly.length >= 12 && weekly.length <= 15);

    const year1 = Date.parse('2027-11-30T23:59:59+05:30');
    const monthly = bucketRange(start, year1);
    assert.equal(monthly.length, 12);

    const year20 = Date.parse('2046-12-01T00:00:00+05:30');
    const capped = bucketRange(start, year20);
    assert.ok(capped.length <= 60);
  });

  it('reconciliation identities match fixture values', () => {
    // Opening ₹2,200 + Udhaar ₹7,250 - Paid ₹4,000 = Due now ₹5,450
    const ledgerRecon = verifyCustomerLedgerRecon({
      openingDuePaise: 220_000,
      creditNetPaise: 725_000,
      paymentsPaise: 400_000,
      closingDuePaise: 545_000,
    });
    assert.equal(ledgerRecon.ok, true);

    // Total bought ₹18,450 = Paid at counter ₹11,200 + Credit ₹7,250
    const billsRecon = verifyCustomerBillsRecon({
      totalBoughtPaise: 1_845_000,
      paidAtCounterPaise: 1_120_000,
      creditOnBillsPaise: 725_000,
    });
    assert.equal(billsRecon.ok, true);

    // Opening ₹8,000 + Purchased ₹64,000 - Paid ₹52,000 = Rest ₹20,000
    const supRecon = verifySupplierRecon({
      openingPayablePaise: 800_000,
      purchasedPaise: 6_400_000,
      paidPaise: 5_200_000,
      closingPayablePaise: 2_000_000,
    });
    assert.equal(supRecon.ok, true);
  });

  it('agingFifo consumes oldest open credit first', () => {
    const asOf = Date.parse('2026-12-31T12:00:00+05:30');
    const d75Ago = Date.parse('2026-10-17T12:00:00+05:30'); // 75 days ago
    const d15Ago = Date.parse('2026-12-16T12:00:00+05:30'); // 15 days ago
    const d5Ago = Date.parse('2026-12-26T12:00:00+05:30');

    const aging = agingFifo(
      [
        { deltaPaise: 50_000, reason: 'CREDIT_SALE', at: d75Ago },
        { deltaPaise: 30_000, reason: 'CREDIT_SALE', at: d15Ago },
        { deltaPaise: -40_000, reason: 'PAYMENT', at: d5Ago },
      ],
      asOf,
    );
    // ₹500 oldest - ₹400 paid = ₹100 (10,000p) left at 75 days; ₹300 (30,000p) at 15 days
    assert.equal(aging.d61_90Paise, 10_000);
    assert.equal(aging.d0_30Paise, 30_000);
    assert.equal(aging.oldestDays, 75);
  });

  it('abcClass, daysOfCover, and reorderQty match hand calculations', () => {
    const classes = abcClass([
      { id: 'p1', profitPaise: 85_000 },
      { id: 'p2', profitPaise: 12_000 },
      { id: 'p3', profitPaise: 3_000 },
    ]);
    assert.equal(classes.get('p1'), 'A');
    assert.equal(classes.get('p2'), 'B');
    assert.equal(classes.get('p3'), 'C');

    // 28,000 milli sold in 28 days = 1,000 milli/day. Stock 5,000 -> 5 days of cover.
    assert.equal(daysOfCover(5000, 28000), 5);
    // Target 14 days = 14,000 milli, deficit 9,000 -> rounded up to Box(8,000) -> 16,000
    assert.equal(
      reorderQty({ stockMilli: 5000, sold28DaysMilli: 28000, targetCoverDays: 14, packFactorMilli: 8000 }),
      16000,
    );
  });

  it('deriveAttendanceDay and buildAttendanceSheet follow MARK > CHECK_IN > dash and 0.5 half days', () => {
    const tIn = Date.parse('2026-12-01T09:00:00+05:30');
    const tOut = Date.parse('2026-12-01T18:00:00+05:30');
    const tDay2 = Date.parse('2026-12-02T10:00:00+05:30');

    const day1 = deriveAttendanceDay('2026-12-01', [
      { id: '1', userId: 'u1', kind: 'CHECK_IN', at: tIn, skewSeconds: 30 },
      { id: '2', userId: 'u1', kind: 'CHECK_OUT', at: tOut, skewSeconds: 700 },
    ]);
    assert.equal(day1.code, 'P');
    assert.equal(day1.workedMinutes, 540);
    assert.equal(day1.timeDiffers, true);

    const sheet = buildAttendanceSheet({
      year: 2026,
      month: 12,
      staff: [{ id: 'u1', name: 'Ravi', role: 'SALESMAN' }],
      events: [
        { id: '1', userId: 'u1', kind: 'CHECK_IN', at: tIn },
        { id: '2', userId: 'u1', kind: 'CHECK_IN', at: tDay2 },
        { id: '3', userId: 'u1', kind: 'MARK', status: 'HALF_DAY', at: tDay2 + 1000 },
      ],
    });
    assert.equal(sheet.daysInMonth, 31);
    assert.equal(sheet.rows[0]!.days[0]!.code, 'P');
    assert.equal(sheet.rows[0]!.days[1]!.code, 'H');
    assert.equal(sheet.rows[0]!.presentTenths, 15); // 1.5 days
  });

  it('AttendanceEventPayloadSchema requires status iff kind is MARK', () => {
    const base = {
      id: '11111111-1111-4111-8111-111111111111',
      user_id: '22222222-2222-4222-8222-222222222222',
      at: 1700000000000,
    };
    assert.doesNotThrow(() => AttendanceEventPayloadSchema.parse({ ...base, kind: 'CHECK_IN' }));
    assert.doesNotThrow(() =>
      AttendanceEventPayloadSchema.parse({ ...base, kind: 'MARK', status: 'HALF_DAY' }),
    );
    assert.throws(() => AttendanceEventPayloadSchema.parse({ ...base, kind: 'MARK' }));
    assert.throws(() =>
      AttendanceEventPayloadSchema.parse({ ...base, kind: 'CHECK_IN', status: 'PRESENT' }),
    );
  });
});
