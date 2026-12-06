import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { isWithinOfficeHours, renderBillHtml } from '@kirana/shared';
import { createTestDatabase, type AppDatabase } from '../src/db/testing';
import { ProductService } from '../src/services/product.service';
import { getUserDirectoryName } from '../src/db/v31-queries';

describe('Employee Profile, Stock Requests, Seller Name & Office Hours', () => {
  let db: AppDatabase;

  beforeEach(async () => {
    db = await createTestDatabase();
  });

  it('evaluates IST office hours accurately for daytime, overnight, and unset schedules', () => {
    // 14:30 IST = 09:00 UTC
    const afternoonIst = Date.UTC(2026, 11, 4, 9, 0, 0);
    // 23:00 IST = 17:30 UTC
    const nightIst = Date.UTC(2026, 11, 4, 17, 30, 0);

    assert.equal(isWithinOfficeHours(afternoonIst, null, null), true);
    assert.equal(isWithinOfficeHours(afternoonIst, '09:00', '21:00'), true);
    assert.equal(isWithinOfficeHours(nightIst, '09:00', '21:00'), false);
    assert.equal(isWithinOfficeHours(nightIst, '22:00', '06:00'), true);
  });

  it('lists only the staff member own stock requests and formats seller name on bill', async () => {
    const prodId = await new ProductService(db).createProduct({
      name: 'Tea 250g',
      unit: 'pc',
      price_paise: 12000,
      initial_stock_milli: 10000,
    });

    await db.stockRequests.create({
      productId: prodId,
      productName: 'Tea 250g',
      productUnit: 'pc',
      requestedBy: 'staff-1',
      requestedByName: 'Amit',
      deltaMilli: 5000,
      reason: 'PURCHASE',
    });
    await db.stockRequests.create({
      productId: prodId,
      productName: 'Tea 250g',
      productUnit: 'pc',
      requestedBy: 'staff-2',
      requestedByName: 'Rahul',
      deltaMilli: 2000,
      reason: 'ADJUSTMENT',
    });

    const staff1Reqs = await db.stockRequests.listByUser('staff-1');
    assert.equal(staff1Reqs.length, 1);
    assert.equal(staff1Reqs[0]?.requested_by, 'staff-1');

    await db.driver.runAsync(
      `INSERT INTO user_directory (id, name, display_name, role, active) VALUES (?, ?, ?, ?, 1);`,
      ['staff-1', 'amit_1234', 'Amit Sharma', 'SALESMAN'],
    );
    const sellerLabel = await getUserDirectoryName(db, 'staff-1');
    assert.equal(sellerLabel, 'Salesman / Amit Sharma');

    const html = renderBillHtml(
      {
        billNo: 'D2-000001',
        soldAt: Date.now(),
        payment: 'CASH',
        totalPaise: 12000,
        staffName: sellerLabel,
        items: [{ name: 'Tea 250g', qtyMilli: 1000, unit: 'pc', unitPricePaise: 12000, lineTotalPaise: 12000 }],
      },
      { name: 'Test Store' },
      'MM80',
    );
    assert.ok(html.includes('Salesman') && html.includes('Amit Sharma'));
  });

  it('uses synced stock_level plus newer local movements in productRepository.findAllWithStock for staff', async () => {
    const prodId = 'prod-staff-stock-1';
    await db.products.upsert({
      id: prodId,
      name: 'Parle-G Gold 100g',
      unit: 'pc',
      price_paise: 1000,
      low_stock_milli: 5000,
    });

    const syncedAt = 1_700_000_000_000;
    await db.driver.runAsync(
      `INSERT INTO stock_level (product_id, stock_milli, updated_at) VALUES (?, ?, ?);`,
      [prodId, 125000, syncedAt],
    );
    // Older movement already reflected in stock_level must not double-count
    await db.stock.recordMovement({
      product_id: prodId,
      created_by: 'staff-1',
      delta_milli: -2000,
      reason: 'SALE',
      at: syncedAt - 1000,
    });
    // Newer offline movement after last pull must be applied on top
    await db.stock.recordMovement({
      product_id: prodId,
      created_by: 'staff-1',
      delta_milli: -1000,
      reason: 'SALE',
      at: syncedAt + 1000,
    });

    const items = await db.products.findAllWithStock();
    assert.equal(items.length, 1);
    assert.equal(items[0]?.stock_milli, 124000);
  });
});
