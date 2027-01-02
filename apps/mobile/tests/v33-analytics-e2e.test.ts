import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, AppDatabase } from '../src/db/testing';
import { ProductService } from '../src/services/product.service';
import { CustomerService } from '../src/services/customer.service';
import { PosService } from '../src/services/pos.service';
import { LedgerService } from '../src/services/ledger.service';
import { AnalyticsService } from '../src/services/analytics.service';
import { buildAttendanceSheet, getIstDayEnd, getIstDayStart } from '@kirana/shared';

describe('v3.3 Analytics Reports, Reconciliation & Attendance E2E (FE-A16)', () => {
  let db: AppDatabase;
  let productService: ProductService;
  let customerService: CustomerService;
  let posService: PosService;
  let ledgerService: LedgerService;
  let analyticsService: AnalyticsService;

  beforeEach(async () => {
    db = await createTestDatabase();
    productService = new ProductService(db);
    customerService = new CustomerService(db);
    posService = new PosService(db);
    ledgerService = new LedgerService(db);
    analyticsService = new AnalyticsService(db);
  });

  it('reconciles Customer report, aggregates multi-unit Products report, and computes Attendance sheet', async () => {
    const prodId = await productService.createProduct({
      name: 'Blue Pen',
      unit: 'pc',
      price_paise: 1200,
      initial_stock_milli: 200000,
    });
    const boxId = await productService.upsertProductUnit({
      productId: prodId,
      name: 'Box',
      factorMilli: 80000,
      pricePaise: 90000,
    });
    const custId = await customerService.createCustomer({ name: 'Ramesh', phone: '9876543210' });

    // Credit sale of 1 Box (80 pc) = ₹900 + Cash sale of 12 pc = ₹144
    await posService.executeCheckout({
      customerId: custId,
      items: [
        {
          productId: prodId,
          unitId: boxId,
          unitName: 'Box',
          unitFactorMilli: 80000,
          qtyMilli: 1000,
          unitPricePaise: 90000,
        },
      ],
      payment: 'CREDIT',
      createdBy: 'owner',
    });
    await posService.executeCheckout({
      customerId: custId,
      items: [
        {
          productId: prodId,
          unitId: null,
          unitName: 'pc',
          unitFactorMilli: 1000,
          qtyMilli: 12000,
          unitPricePaise: 1200,
        },
      ],
      payment: 'CASH',
      createdBy: 'owner',
    });
    await ledgerService.recordPayment({
      customerId: custId,
      amountPaise: 40000,
    });

    const now = Date.now();
    const fromMs = getIstDayStart(now);
    const toMs = getIstDayEnd(now);

    const defs = await analyticsService.buildReportDefinitions();

    // 1. Customer report reconciliation
    const custData = await defs.customers!.load({ fromMs, toMs, subjectId: custId });
    assert.equal(custData.recon?.ok, true);
    assert.equal(custData.kpis[0]!.valueText, '₹1044'); // 900 + 144

    // 2. Products report combines 1 Box (80 pc) + 12 pc = 92 pc
    const prodData = await defs.products!.load({ fromMs, toMs, subjectId: null });
    assert.equal(prodData.rows[0]!.cells.qty, '92 pc');
    assert.equal(prodData.rows[0]!.cells.rev, '₹1044');

    // 3. Udhaar report
    const udhaarData = await defs.udhaar!.load({ fromMs, toMs, subjectId: null });
    assert.equal(udhaarData.kpis[0]!.valueText, '₹500'); // 900 - 400

    // 4. Attendance check-in & MARK override
    await analyticsService.recordAttendance({
      userId: '11111111-1111-4111-8111-111111111111',
      markedBy: 'owner',
      kind: 'CHECK_IN',
      at: now,
    });
    await analyticsService.recordAttendance({
      userId: '11111111-1111-4111-8111-111111111111',
      markedBy: 'owner',
      kind: 'MARK',
      status: 'HALF_DAY',
      at: now + 1000,
    });

    const d = new Date();
    const events = await db.analytics.getAttendanceEventsForMonth(
      d.getFullYear(),
      d.getMonth() + 1,
      '11111111-1111-4111-8111-111111111111',
    );
    const sheet = buildAttendanceSheet({
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      staff: [{ id: '11111111-1111-4111-8111-111111111111', name: 'Ravi', role: 'SALESMAN' }],
      events,
    });
    assert.equal(sheet.rows[0]!.presentTenths, 5); // 0.5 day
  });
});
