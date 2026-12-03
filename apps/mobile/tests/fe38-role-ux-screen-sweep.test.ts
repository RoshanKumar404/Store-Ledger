import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase } from '../src/db/testing';
import { generateUuid } from '../src/db/utils/id-generator';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('FE-38: Role UX Tests, Screen Sweeps & End-to-End Invariants', () => {
  it('Screen Sweep: Staff screens must never expose profit, margin, or supplier cost labels (§FE-38)', () => {
    const screensDir = path.resolve(__dirname, '../src/screens');
    const posComponentsDir = path.resolve(__dirname, '../src/components/pos');

    const staffFiles = [
      path.join(screensDir, 'SellScreen.tsx'),
      path.join(posComponentsDir, 'MyBillsModal.tsx'),
      path.join(posComponentsDir, 'ReceiptModal.tsx'),
      path.join(screensDir, 'CustomerListScreen.tsx'),
      path.join(screensDir, 'CustomerLedgerScreen.tsx'),
      path.join(path.resolve(__dirname, '../src/components/products'), 'StockSheetModal.tsx'),
      path.join(path.resolve(__dirname, '../src/components/products'), 'StockRequestsModal.tsx'),
    ];

    // Forbidden patterns that must never appear on staff screens
    const forbiddenLabels = [
      /today'?s\s+profit/i,
      /gross\s+margin/i,
      /net\s+profit/i,
      /unit_cost_paise/i,
      /supplier_payment/i,
      /expected_cash/i,
      /diff_paise/i,
      /sales\s+so\s+far/i,
    ];

    for (const filePath of staffFiles) {
      if (!fs.existsSync(filePath)) continue;
      const content = fs.readFileSync(filePath, 'utf-8');

      for (const pattern of forbiddenLabels) {
        assert.ok(
          !pattern.test(content),
          `SECURITY / UX LEAK: Forbidden label ${pattern} found in staff file: ${filePath}`,
        );
      }
    }
  });

  it('Zero raw role string comparison invariant across all screen and modal components', () => {
    const targetDirs = [
      path.resolve(__dirname, '../src/screens'),
      path.resolve(__dirname, '../src/components/pos'),
      path.resolve(__dirname, '../src/components/products'),
      path.resolve(__dirname, '../src/components/customers'),
    ];

    const rawRolePattern = /role\s*===?\s*['"`](OWNER|SALESMAN|STOREMAN|EMPLOYEE)['"`]/;

    for (const dir of targetDirs) {
      if (!fs.existsSync(dir)) continue;
      const files = fs.readdirSync(dir).filter((f) => f.endsWith('.tsx') || f.endsWith('.ts'));

      for (const file of files) {
        const fullPath = path.join(dir, file);
        const content = fs.readFileSync(fullPath, 'utf-8');

        assert.ok(
          !rawRolePattern.test(content),
          `INVARIANT VIOLATION: Raw role string comparison found in ${file}. Use useCan() instead.`,
        );
      }
    }
  });

  it('End-to-End Flow: Salesman sells offline, owner reviews and verifies sale (§FE-38)', async () => {
    const salesmanId = generateUuid();
    const ownerId = generateUuid();
    const productId = generateUuid();
    const customerId = generateUuid();

    // 1. Salesman Database Profile
    const salesmanDb = await createTestDatabase('SALESMAN');

    // Setup customer and product in salesman local database
    await salesmanDb.customers.upsert({
      id: customerId,
      name: 'Mohan Sharma',
      phone: '9876543210',
    });
    await salesmanDb.products.upsert({
      id: productId,
      name: 'Basmati Rice 1kg',
      unit: 'pc',
      price_paise: 12000,
      low_stock_milli: 5000,
    });
    // Pulled stock snapshot
    await salesmanDb.applyPulledChanges([
      {
        entity: 'stock_level',
        row: {
          product_id: productId,
          stock_milli: 10000,
          updated_at: Date.now(),
        },
      },
    ]);

    // Salesman performs offline cash sale of 2 units (2000 milli)
    const saleResult = await salesmanDb.sales.executeCheckout({
      createdBy: salesmanId,
      payment: 'CASH',
      items: [
        {
          productId,
          qtyMilli: 2000,
          unitPricePaise: 12000,
        },
      ],
    });

    assert.equal(saleResult.totalPaise, 24000);

    // Salesman stock reflects server snapshot minus local pending outbox op
    const remainingStock = await salesmanDb.stock.getCurrentStockMilli(productId);
    assert.equal(remainingStock, 8000);

    // 2. Owner Database Profile (simulates sync pull into owner device)
    const ownerDb = await createTestDatabase('OWNER');
    await ownerDb.products.upsert({
      id: productId,
      name: 'Basmati Rice 1kg',
      unit: 'pc',
      price_paise: 12000,
      low_stock_milli: 5000,
    });

    // Pulled sale into owner database
    await ownerDb.applyPulledChanges([
      {
        entity: 'sale',
        row: {
          id: saleResult.saleId,
          customer_id: null,
          created_by: salesmanId,
          total_paise: 24000,
          payment: 'CASH',
          sold_at: Date.now(),
        },
      },
      {
        entity: 'sale_item',
        row: {
          id: generateUuid(),
          sale_id: saleResult.saleId,
          product_id: productId,
          qty_milli: 2000,
          unit_price_paise: 12000,
          line_total_paise: 24000,
        },
      },
    ]);

    // Owner queries unverified sales from local SQL
    const unverifiedSales = await ownerDb.driver.getAllAsync<{ id: string; created_by: string; decision: string | null }>(
      `
      SELECT s.id, s.created_by, r.decision
      FROM sale s
      LEFT JOIN sale_review r ON r.sale_id = s.id
      WHERE (r.decision IS NULL OR r.decision = 'UNVERIFIED')
        AND s.created_by <> ?;
      `,
      [ownerId],
    );

    assert.equal(unverifiedSales.length, 1);
    assert.equal(unverifiedSales[0]!.id, saleResult.saleId);
    assert.equal(unverifiedSales[0]!.created_by, salesmanId);
    assert.equal(unverifiedSales[0]!.decision, null);

    // Owner verifies the sale with SALE_REVIEW op
    const reviewTime = Date.now();
    await ownerDb.driver.runAsync(
      `INSERT INTO sale_review (sale_id, decision, reviewed_by, reviewed_at, note)
       VALUES (?, 'VERIFIED', ?, ?, NULL);`,
      [saleResult.saleId, ownerId, reviewTime],
    );

    // After verification, sale is no longer unverified
    const remainingUnverified = await ownerDb.driver.getAllAsync(
      `
      SELECT s.id
      FROM sale s
      LEFT JOIN sale_review r ON r.sale_id = s.id
      WHERE (r.decision IS NULL OR r.decision = 'UNVERIFIED')
        AND s.created_by <> ?;
      `,
      [ownerId],
    );
    assert.equal(remainingUnverified.length, 0);
  });
});
