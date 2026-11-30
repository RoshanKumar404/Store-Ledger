import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, AppDatabase } from '../src/db/testing';
import { getIstDayStart, getIstDayEnd, isSameIstDay } from '@kirana/shared';
import { TodayService } from '../src/services/today.service';
import { PosService } from '../src/services/pos.service';
import { ProductService } from '../src/services/product.service';
import { LedgerService } from '../src/services/ledger.service';
import { CustomerService } from '../src/services/customer.service';

describe('FE-10: Today Screen & IST Day-Boundary Aggregations', () => {
  let db: AppDatabase;
  let todayService: TodayService;
  let posService: PosService;
  let productService: ProductService;
  let ledgerService: LedgerService;
  let customerService: CustomerService;

  beforeEach(async () => {
    db = await createTestDatabase();
    todayService = new TodayService(db);
    posService = new PosService(db);
    productService = new ProductService(db);
    ledgerService = new LedgerService(db);
    customerService = new CustomerService(db);
  });

  describe('1. IST Day-Boundary Math Helper (§3 Rule 9)', () => {
    it('should compute exact 00:00:00.000 IST start and 23:59:59.999 IST end', () => {
      // 2026-10-19 12:00:00 IST (Indian Noon)
      // IST is UTC+05:30 -> UTC is 2026-10-19 06:30:00 UTC
      const indianNoonUtc = Date.UTC(2026, 9, 19, 6, 30, 0, 0); // Month is 0-indexed: 9 = October

      const dayStart = getIstDayStart(indianNoonUtc);
      const dayEnd = getIstDayEnd(indianNoonUtc);

      // 00:00:00 IST on 2026-10-19 corresponds to 2026-10-18 18:30:00.000 UTC
      const expectedStartUtc = Date.UTC(2026, 9, 18, 18, 30, 0, 0);
      // 23:59:59.999 IST on 2026-10-19 corresponds to 2026-10-19 18:29:59.999 UTC
      const expectedEndUtc = Date.UTC(2026, 9, 19, 18, 29, 59, 999);

      assert.equal(dayStart, expectedStartUtc, 'IST day start must match 18:30:00 UTC of previous day');
      assert.equal(dayEnd, expectedEndUtc, 'IST day end must match 18:29:59.999 UTC of current day');
      assert.equal(dayEnd - dayStart, 86_400_000 - 1, 'Duration must equal exactly 24h minus 1ms');
    });

    it('should correctly identify same IST day vs different IST day', () => {
      // 23:59:59 IST on Day 1
      const day1Night = Date.UTC(2026, 9, 18, 18, 29, 59, 999);
      // 00:00:00 IST on Day 2 (1 ms later)
      const day2Midnight = Date.UTC(2026, 9, 18, 18, 30, 0, 0);
      // 08:00:00 IST on Day 2
      const day2Morning = Date.UTC(2026, 9, 19, 2, 30, 0, 0);

      assert.equal(isSameIstDay(day1Night, day2Midnight), false, 'Midnight IST is the next day');
      assert.equal(isSameIstDay(day2Midnight, day2Morning), true, 'Same IST day for morning and midnight');
    });
  });

  describe('2. Boundary Tests Around Midnight IST (§FE-10 Acceptance Invariant)', () => {
    it('should partition sales exactly at midnight IST without bleeding into neighboring days', async () => {
      // Create product
      const prodId = await productService.createProduct({
        name: 'Dairy Milk 50g',
        unit: 'pc',
        price_paise: 4000, // ₹40.00
        initial_stock_milli: 100000,
      });

      // Midnight IST boundary: 2026-10-19 00:00:00 IST = 2026-10-18 18:30:00 UTC
      const day1LastMs = Date.UTC(2026, 9, 18, 18, 29, 59, 999); // 23:59:59.999 IST Day 1
      const day2FirstMs = Date.UTC(2026, 9, 18, 18, 30, 0, 0); // 00:00:00.000 IST Day 2
      const day2SecondMs = Date.UTC(2026, 9, 18, 18, 30, 0, 1); // 00:00:00.001 IST Day 2

      // Sale 1: Sold at Day 1 23:59:59.999 IST (₹40.00)
      await posService.executeCheckout({
        soldAt: day1LastMs,
        payment: 'CASH',
        items: [{ productId: prodId, qtyMilli: 1000, unitPricePaise: 4000 }],
      });

      // Sale 2: Sold at Day 2 00:00:00.000 IST (₹80.00)
      await posService.executeCheckout({
        soldAt: day2FirstMs,
        payment: 'UPI',
        items: [{ productId: prodId, qtyMilli: 2000, unitPricePaise: 4000 }],
      });

      // Sale 3: Sold at Day 2 00:00:00.001 IST (₹120.00)
      await posService.executeCheckout({
        soldAt: day2SecondMs,
        payment: 'CASH',
        items: [{ productId: prodId, qtyMilli: 3000, unitPricePaise: 4000 }],
      });

      // Query Summary for Day 1
      const day1Summary = await todayService.getTodaySummary(day1LastMs);
      assert.equal(day1Summary.salesCount, 1, 'Day 1 should have exactly 1 sale');
      assert.equal(day1Summary.salesTotalPaise, 4000, 'Day 1 total must be ₹40.00');
      assert.equal(day1Summary.cashSalesPaise, 4000);
      assert.equal(day1Summary.upiSalesPaise, 0);

      // Query Summary for Day 2
      const day2Summary = await todayService.getTodaySummary(day2FirstMs);
      assert.equal(day2Summary.salesCount, 2, 'Day 2 should have exactly 2 sales');
      assert.equal(day2Summary.salesTotalPaise, 8000 + 12000, 'Day 2 total must be ₹200.00 (20000 paise)');
      assert.equal(day2Summary.cashSalesPaise, 12000);
      assert.equal(day2Summary.upiSalesPaise, 8000);
    });
  });

  describe('3. Today Metrics Breakdown & Low Stock Alerts (§FE-10)', () => {
    it('should aggregate Cash, UPI, Credit sales, payments received, and low-stock items', async () => {
      const now = Date.UTC(2026, 9, 19, 8, 0, 0, 0); // 13:30 IST

      // 1. Create a customer
      const custId = await customerService.createCustomer({
        name: 'Rahul Mehra',
        phone: '9899887766',
      });

      // 2. Create products
      const p1 = await productService.createProduct({
        name: 'Fortune Sunlite Oil 1L',
        unit: 'l',
        price_paise: 16000,
        initial_stock_milli: 2000, // 2 L (Low stock threshold: 5L)
        low_stock_milli: 5000,
      });

      const p2 = await productService.createProduct({
        name: 'Aashirvaad Atta 10kg',
        unit: 'pc',
        price_paise: 48000,
        initial_stock_milli: 20000, // 20 pcs
        low_stock_milli: 5000,
      });

      // Sale 1: Cash sale ₹160.00
      await posService.executeCheckout({
        soldAt: now,
        payment: 'CASH',
        items: [{ productId: p1, qtyMilli: 1000, unitPricePaise: 16000 }],
      });

      // Sale 2: Credit sale ₹480.00 to Rahul
      await posService.executeCheckout({
        soldAt: now + 1000,
        customerId: custId,
        payment: 'CREDIT',
        items: [{ productId: p2, qtyMilli: 1000, unitPricePaise: 48000 }],
      });

      // Payment: Rahul pays ₹200.00 towards his Udhaar today
      await ledgerService.recordPayment({
        customerId: custId,
        amountPaise: 20000,
        at: now + 2000,
        refId: 'CASH-REC',
      });

      const summary = await todayService.getTodaySummary(now);

      // Verify Sales Metrics
      assert.equal(summary.salesCount, 2);
      assert.equal(summary.salesTotalPaise, 16000 + 48000); // ₹640.00
      assert.equal(summary.cashSalesPaise, 16000);
      assert.equal(summary.creditSalesPaise, 48000);

      // Verify Payments Received
      assert.equal(summary.paymentsReceivedPaise, 20000); // ₹200.00

      // Verify Low Stock items (p1 has 1L remaining, low_stock is 5L -> triggered!)
      assert.equal(summary.lowStockCount, 1);
      assert.equal(summary.lowStockProducts[0]!.id, p1);
      assert.equal(summary.lowStockProducts[0]!.name, 'Fortune Sunlite Oil 1L');
    });
  });
});
