import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../src/db/testing';
import { getDatabaseNameForUser } from '../src/db';
import { generateUuid } from '../src/db/utils/id-generator';

describe('FE-27: Staff Local Database Profile & Visibility Isolation', () => {
  it('should generate distinct database file names per user id', () => {
    const ownerId = 'usr_owner_123';
    const salesmanId = 'usr_sales_456';

    assert.equal(getDatabaseNameForUser(ownerId), 'kirana_usr_owner_123.db');
    assert.equal(getDatabaseNameForUser(salesmanId), 'kirana_usr_sales_456.db');
    assert.equal(getDatabaseNameForUser(null), 'kirana_ledger.db');
    assert.equal(getDatabaseNameForUser(undefined), 'kirana_ledger.db');
  });

  it('should never create cost, supplier, or sale_flag tables on staff database profile', async () => {
    // 1. Staff database (SALESMAN)
    const staffDb = await createTestDatabase('SALESMAN');
    const staffTables = await staffDb.driver.getAllAsync<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table';`,
    );
    const staffTableNames = staffTables.map((t) => t.name);

    // Forbidden tables on staff device (§8.2, §BE-34 leak test)
    const forbiddenTables = [
      'product_cost',
      'sale_item_cost',
      'sale_flag',
      'supplier',
      'purchase',
      'purchase_item',
      'supplier_payment',
      'stock_purchase',
    ];

    for (const forbidden of forbiddenTables) {
      assert.ok(
        !staffTableNames.includes(forbidden),
        `SECURITY LEAK: Staff DB must never contain table '${forbidden}'`,
      );
    }

    // Verify staff cash_close table exists but lacks expected_paise and diff_paise columns
    assert.ok(staffTableNames.includes('cash_close'));
    const cashCloseCols = await staffDb.driver.getAllAsync<{ name: string }>(
      `PRAGMA table_info(cash_close);`,
    );
    const cashColNames = cashCloseCols.map((c) => c.name);
    assert.ok(!cashColNames.includes('expected_paise'), 'Staff cash_close must not have expected_paise');
    assert.ok(!cashColNames.includes('diff_paise'), 'Staff cash_close must not have diff_paise');
  });

  it('should create all financial, supplier, and review tables on owner database profile', async () => {
    // Owner database
    const ownerDb = await createTestDatabase('OWNER');
    const ownerTables = await ownerDb.driver.getAllAsync<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table';`,
    );
    const ownerTableNames = ownerTables.map((t) => t.name);

    const ownerRequiredTables = [
      'product_cost',
      'sale_item_cost',
      'sale_flag',
      'supplier',
      'purchase',
      'purchase_item',
      'supplier_payment',
      'stock_purchase',
      'stock_level',
      'customer_balance',
      'sale_review',
    ];

    for (const req of ownerRequiredTables) {
      assert.ok(
        ownerTableNames.includes(req),
        `Owner DB must contain '${req}'`,
      );
    }

    // Verify owner cash_close has expected_paise and diff_paise columns
    const cashCloseCols = await ownerDb.driver.getAllAsync<{ name: string }>(
      `PRAGMA table_info(cash_close);`,
    );
    const cashColNames = cashCloseCols.map((c) => c.name);
    assert.ok(cashColNames.includes('expected_paise'));
    assert.ok(cashColNames.includes('diff_paise'));
  });

  it('should calculate staff stock from server snapshot plus pending outbox movements (§6.3)', async () => {
    const staffDb = await createTestDatabase('SALESMAN');
    const productId = generateUuid();

    // 1. Pulled stock snapshot
    await staffDb.applyPulledChanges([
      {
        entity: 'stock_level',
        row: {
          product_id: productId,
          stock_milli: 15000, // 15 pcs
          updated_at: Date.now(),
        },
      },
    ]);

    // Snapshot only: 15000 milli
    let stock = await staffDb.stock.getCurrentStockMilli(productId);
    assert.equal(stock, 15000);

    // 2. Pending local checkout op in outbox (-2000 milli)
    await staffDb.driver.runAsync(
      `INSERT INTO outbox (op_id, type, payload, state, attempts, next_retry_at)
       VALUES (?, 'CREATE_SALE', ?, 'PENDING', 0, 0);`,
      [
        generateUuid(),
        JSON.stringify({
          movements: [{ product_id: productId, delta_milli: -2000 }],
        }),
      ],
    );

    // Stock should now reflect 15000 - 2000 = 13000
    stock = await staffDb.stock.getCurrentStockMilli(productId);
    assert.equal(stock, 13000);
  });

  it('should clear local stock tables and reset pull cursor when stock_view is revoked (§6.4)', async () => {
    const staffDb = await createTestDatabase('STOREMAN');
    const productId = generateUuid();

    // Populate stock projection
    await staffDb.applyPulledChanges([
      {
        entity: 'stock_level',
        row: {
          product_id: productId,
          stock_milli: 50000,
          updated_at: Date.now(),
        },
      },
    ]);
    await staffDb.syncState.setCursor(142);

    assert.equal(await staffDb.syncState.getCursor(), 142);
    let stock = await staffDb.stock.getCurrentStockMilli(productId);
    assert.equal(stock, 50000);

    // Revocation triggers cleanup
    await staffDb.handleVisibilityRevocation({ stockViewRevoked: true });

    // Cursor reset to 0
    assert.equal(await staffDb.syncState.getCursor(), 0);

    // Stock level projection table wiped
    const count = await staffDb.driver.getFirstAsync<{ cnt: number }>(
      `SELECT COUNT(*) as cnt FROM stock_level;`,
    );
    assert.equal(count?.cnt, 0);
  });
});
