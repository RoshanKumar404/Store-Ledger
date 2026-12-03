import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../src/db/testing';
import { queryExportBillsChunk } from '../src/db/v31-queries';

describe('FE-22: Performance Benchmark (5,000 products & 100,000 movements)', () => {
  it('measures stock aggregation, keyset bills, customer history, and export chunk queries', async () => {
    const db = await createTestDatabase();
    const now = Date.now();
    const custId = 'cust-perf-1';

    await db.customers.upsert({
      id: custId,
      customer_no: 'D1-C0001',
      name: 'Perf Customer',
      phone: '9876543210',
    });

    // Seed 5,000 products, 100,000 stock movements, and 5,000 sales in one transaction
    await db.driver.withExclusiveTransaction(async (tx) => {
      for (let i = 0; i < 5000; i++) {
        await tx.runAsync(
          `INSERT INTO product (id, name, unit, price_paise, low_stock_milli) VALUES (?, ?, 'kg', ?, 1000);`,
          [`p-${i}`, `Product ${i}`, 1000 + (i % 500)],
        );
      }

      for (let i = 0; i < 100_000; i++) {
        const prodIdx = i % 5000;
        await tx.runAsync(
          `INSERT INTO stock_movement (id, product_id, created_by, delta_milli, reason, at) VALUES (?, ?, 'owner', ?, 'PURCHASE', ?);`,
          [`m-${i}`, `p-${prodIdx}`, 1000, now - i],
        );
      }

      for (let i = 0; i < 5000; i++) {
        const saleId = `s-${i}`;
        const cId = i % 10 === 0 ? custId : null;
        await tx.runAsync(
          `INSERT INTO sale (id, bill_no, customer_id, created_by, total_paise, payment, sold_at) VALUES (?, ?, ?, 'owner', 2500, 'CASH', ?);`,
          [saleId, `D1-${String(i + 1).padStart(6, '0')}`, cId, now - i * 1000],
        );
        await tx.runAsync(
          `INSERT INTO sale_item (id, sale_id, product_id, qty_milli, unit_price_paise, line_total_paise) VALUES (?, ?, ?, 1000, 2500, 2500);`,
          [`si-${i}`, saleId, `p-${i % 50}`],
        );
      }
    });

    const t0 = performance.now();
    const stockRows = await db.products.findAllWithStock();
    const stockMs = performance.now() - t0;
    assert.equal(stockRows.length, 5000);

    const t1 = performance.now();
    const billsPage1 = await db.sales.queryBillsPage({ limit: 30, includeFlagCount: true });
    const billsMs = performance.now() - t1;
    assert.equal(billsPage1.length, 30);

    const t2 = performance.now();
    const summary = await db.sales.getCustomerPurchaseSummary(custId);
    const top = await db.sales.getCustomerTopProducts(custId, 10);
    const custMs = performance.now() - t2;
    assert.equal(summary.bills, 500);
    assert.ok(top.length > 0);

    const t3 = performance.now();
    const exportRows = await queryExportBillsChunk(
      db,
      'WHERE s.sold_at >= ? AND s.sold_at <= ?',
      [now - 10_000_000, now + 1000],
      2000,
      0,
    );
    const exportMs = performance.now() - t3;
    assert.equal(exportRows.length, 2000);

    console.log(
      `[FE-22 Perf] 5k stock(100k mvmts)=${stockMs.toFixed(1)}ms | billsPage30=${billsMs.toFixed(1)}ms | custSummary+Top=${custMs.toFixed(1)}ms | export2k=${exportMs.toFixed(1)}ms`,
    );

    assert.ok(stockMs < 1500, `Stock query too slow: ${stockMs}ms`);
    assert.ok(billsMs < 500, `Bills page query too slow: ${billsMs}ms`);
    assert.ok(custMs < 500, `Customer history query too slow: ${custMs}ms`);
    assert.ok(exportMs < 500, `Export chunk query too slow: ${exportMs}ms`);
  });
});
