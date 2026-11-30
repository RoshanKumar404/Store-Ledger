import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createTestDatabase, AppDatabase, escapeLike } from '../src/db/testing';
import { migrations } from '../src/db';
import { CreateSalePayloadSchema } from '@kirana/shared';
import { generateUuid } from '../src/db/utils/id-generator';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('FE-02: SQLite WAL Local Database Engine & Repositories', () => {
  let db: AppDatabase;

  beforeEach(async () => {
    // Each test receives a clean, isolated in-memory SQLite database
    db = await createTestDatabase();
  });

  describe('1. Schema Migrations & PRAGMA user_version', () => {
    it('should successfully run migrations from an empty database and advance version', async () => {
      const version = await db.migrator.getCurrentVersion();
      assert.equal(version, migrations.length, `Database should be migrated to version ${migrations.length}`);

      // Verify that all core tables exist in sqlite_master
      const tables = await db.driver.getAllAsync<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name ASC;`,
      );
      const tableNames = tables.map((t) => t.name);

      const requiredTables = [
        'customer',
        'ledger_entry',
        'movement_review',
        'outbox',
        'product',
        'sale',
        'sale_item',
        'stock_movement',
        'sync_log',
        'sync_state',
        'expense',
        'stock_purchase',
      ];

      for (const required of requiredTables) {
        assert.ok(
          tableNames.includes(required),
          `Expected table '${required}' to exist in SQLite database`,
        );
      }
    });

    it('should be idempotent when migrate is called again', async () => {
      const result = await db.migrator.migrate();
      assert.equal(result.appliedCount, 0, 'No additional migrations should apply');
      assert.equal(result.currentVersion, migrations.length);
    });
  });

  describe('2. Atomic Checkout & Outbox Coupling Invariant', () => {
    it('should commit sale, items, stock movement, ledger entry, and outbox op together in one exclusive transaction', async () => {
      const customerId = generateUuid();
      const productId = generateUuid();
      const userId = generateUuid();

      // Setup customer and product
      await db.customers.upsert({
        id: customerId,
        name: 'Ramesh Kumar',
        phone: '9876543210',
      });

      await db.products.upsert({
        id: productId,
        name: 'Aashirvaad Atta 5kg',
        unit: 'pc',
        price_paise: 27500, // ₹275.00
        low_stock_milli: 5000,
      });

      // Give initial stock: 20 pcs
      await db.stock.recordMovement({
        product_id: productId,
        created_by: userId,
        delta_milli: 20000,
        reason: 'PURCHASE',
      });

      const initialStock = await db.stock.getCurrentStockMilli(productId);
      assert.equal(initialStock, 20000);

      // Perform Credit checkout for 2 bags of Atta
      const checkoutResult = await db.sales.executeCheckout({
        customerId,
        createdBy: userId,
        payment: 'CREDIT',
        items: [
          {
            productId,
            qtyMilli: 2000, // 2 items
            unitPricePaise: 27500,
          },
        ],
      });

      assert.equal(checkoutResult.totalPaise, 55000); // 2 * ₹275 = ₹550.00
      assert.equal(checkoutResult.itemsCount, 1);

      // Verify Sale row exists
      const savedSale = await db.sales.findById(checkoutResult.saleId);
      assert.ok(savedSale);
      assert.equal(savedSale.total_paise, 55000);
      assert.equal(savedSale.payment, 'CREDIT');
      assert.equal(savedSale.items.length, 1);
      assert.equal(savedSale.items[0]!.qty_milli, 2000);
      assert.equal(savedSale.items[0]!.line_total_paise, 55000);

      // Verify Stock movement deducted 2 items (-2000 milli)
      const postStock = await db.stock.getCurrentStockMilli(productId);
      assert.equal(postStock, 18000, 'Stock should be deducted from 20000 to 18000');

      // Verify Udhaar ledger entry was created (+55000 paise customer balance)
      const balance = await db.ledger.getCustomerBalancePaise(customerId);
      assert.equal(balance, 55000, 'Customer should owe ₹550.00');

      // Verify Outbox row was created with CREATE_SALE op
      const pendingOps = await db.outbox.getPendingOps();
      assert.equal(pendingOps.length, 1);
      assert.equal(pendingOps[0]!.op_id, checkoutResult.opId);
      assert.equal(pendingOps[0]!.type, 'CREATE_SALE');

      // Verify outbox payload strictly validates against shared contract
      const parsedPayload = JSON.parse(pendingOps[0]!.payload);
      const validatedPayload = CreateSalePayloadSchema.parse(parsedPayload);
      assert.equal(validatedPayload.sale.id, checkoutResult.saleId);
      assert.equal(validatedPayload.sale.total_paise, 55000);
      assert.equal(validatedPayload.items.length, 1);
      assert.equal(validatedPayload.movements.length, 1);
      assert.equal(validatedPayload.movements[0]!.delta_milli, -2000);
      assert.ok(validatedPayload.ledger_entry);
      assert.equal(validatedPayload.ledger_entry.delta_paise, 55000);
    });

    it('should rollback completely on failure leaving zero partial sale or outbox records', async () => {
      const userId = generateUuid();

      // Attempt checkout without customer on CREDIT (should throw error)
      await assert.rejects(async () => {
        await db.sales.executeCheckout({
          customerId: null, // Invalid: credit requires customer
          createdBy: userId,
          payment: 'CREDIT',
          items: [
            {
              productId: generateUuid(),
              qtyMilli: 1000,
              unitPricePaise: 1000,
            },
          ],
        });
      }, /Credit sales require a valid customer/);

      // Assert zero rows were inserted across all tables
      const salesCount = (await db.sales.findRecent()).length;
      const outboxCount = await db.outbox.getPendingCount();

      assert.equal(salesCount, 0, 'No sale rows should exist after failed checkout');
      assert.equal(outboxCount, 0, 'No outbox rows should exist after failed checkout');
    });
  });

  describe('3. LIKE Escaping & Product Search Security (§FE-04)', () => {
    it('should correctly escape % and _ so they do not act as SQL wildcards', async () => {
      assert.equal(escapeLike('100% Natural'), '100\\% Natural');
      assert.equal(escapeLike('item_one'), 'item\\_one');
      assert.equal(escapeLike('c:\\test'), 'c:\\\\test');

      // Seed products with literal % and _
      await db.products.upsert({
        id: generateUuid(),
        name: '100% Pure Ghee',
        unit: 'kg',
        price_paise: 65000,
      });

      await db.products.upsert({
        id: generateUuid(),
        name: '1000 Items Super Pack',
        unit: 'pc',
        price_paise: 10000,
      });

      await db.products.upsert({
        id: generateUuid(),
        name: 'product_test',
        unit: 'pc',
        price_paise: 500,
      });

      await db.products.upsert({
        id: generateUuid(),
        name: 'productxtest',
        unit: 'pc',
        price_paise: 500,
      });

      // Searching for literal "100%" must return ONLY "100% Pure Ghee", NOT "1000 Items"
      const percentResults = await db.products.findAllWithStock('100%');
      assert.equal(percentResults.length, 1);
      assert.equal(percentResults[0]!.name, '100% Pure Ghee');

      // Searching for literal "product_" must return ONLY "product_test", NOT "productxtest"
      const underscoreResults = await db.products.findAllWithStock('product_');
      assert.equal(underscoreResults.length, 1);
      assert.equal(underscoreResults[0]!.name, 'product_test');
    });
  });

  describe('4. Derived Stock Aggregation & Review Invalidation (§4)', () => {
    it('should dynamically sum stock movements and exclude movements marked REJECTED', async () => {
      const productId = generateUuid();
      const userId = generateUuid();

      await db.products.upsert({
        id: productId,
        name: 'Basmati Rice',
        unit: 'kg',
        price_paise: 9500,
        low_stock_milli: 10000,
      });

      // Initial Stock: +50,000 milli (50 kg)
      await db.stock.recordMovement({
        product_id: productId,
        created_by: userId,
        delta_milli: 50000,
        reason: 'PURCHASE',
      });

      // Sale: -15,000 milli (15 kg)
      await db.stock.recordMovement({
        product_id: productId,
        created_by: userId,
        delta_milli: -15000,
        reason: 'SALE',
      });

      let stock = await db.stock.getCurrentStockMilli(productId);
      assert.equal(stock, 35000, '50kg - 15kg = 35kg');

      // Add suspicious adjustment movement: -20,000 milli
      const damageMovementId = await db.stock.recordMovement({
        product_id: productId,
        created_by: userId,
        delta_milli: -20000,
        reason: 'ADJUSTMENT',
      });

      stock = await db.stock.getCurrentStockMilli(productId);
      assert.equal(stock, 15000, '35kg - 20kg = 15kg');

      // Owner reviews and REJECTS the damage movement
      await db.driver.runAsync(
        `
        INSERT INTO movement_review (movement_id, decision, reviewed_by, reviewed_at, note)
        VALUES (?, 'REJECTED', ?, ?, 'False damage claim');
        `,
        [damageMovementId, userId, Date.now()],
      );

      // Derived query MUST ignore rejected movements!
      stock = await db.stock.getCurrentStockMilli(productId);
      assert.equal(stock, 35000, 'Rejected movement must be excluded from stock calculation');

      // Also verify via products.findAllWithStock()
      const products = await db.products.findAllWithStock('Basmati Rice');
      assert.equal(products.length, 1);
      assert.equal(products[0]!.stock_milli, 35000);
    });
  });

  describe('5. Udhaar Ledger Reconciliation (§4, §FE-09)', () => {
    it('should reconcile balance accurately across credit sales and payments', async () => {
      const customerId = generateUuid();
      const userId = generateUuid();

      await db.customers.upsert({
        id: customerId,
        name: 'Suresh Patel',
        phone: '9845012345',
      });

      // Day 1: Credit sale for ₹420.00 (+42000 paise)
      await db.ledger.recordEntry({
        customer_id: customerId,
        created_by: userId,
        delta_paise: 42000,
        reason: 'CREDIT_SALE',
      });

      // Day 2: Credit sale for ₹251.00 (+25100 paise)
      await db.ledger.recordEntry({
        customer_id: customerId,
        created_by: userId,
        delta_paise: 25100,
        reason: 'CREDIT_SALE',
      });

      let balance = await db.ledger.getCustomerBalancePaise(customerId);
      assert.equal(balance, 67100, '₹420 + ₹251 = ₹671 owed');

      // Customer makes partial payment of ₹300.00 (-30000 paise)
      await db.ledger.recordEntry({
        customer_id: customerId,
        created_by: userId,
        delta_paise: -30000,
        reason: 'PAYMENT',
      });

      balance = await db.ledger.getCustomerBalancePaise(customerId);
      assert.equal(balance, 37100, '₹671 - ₹300 = ₹371 owed');

      // Verify in customer list with balance
      const customers = await db.customers.findAllWithBalance('Suresh');
      assert.equal(customers.length, 1);
      assert.equal(customers[0]!.owed_paise, 37100);
    });
  });

  describe('6. Sync State & Mutual Exclusion Lease Coordination (§6)', () => {
    it('should generate and persist device_id and manage cursor sequence', async () => {
      const deviceId = await db.syncState.getDeviceId();
      assert.ok(deviceId && deviceId.length > 10, 'Device ID should be generated');

      // Consecutive calls should return the same deviceId
      const sameId = await db.syncState.getDeviceId();
      assert.equal(sameId, deviceId);

      // Cursor sequence
      assert.equal(await db.syncState.getCursor(), 0);
      await db.syncState.setCursor(42);
      assert.equal(await db.syncState.getCursor(), 42);
    });

    it('should coordinate mutual exclusion lease between foreground and background workers', async () => {
      const leaseA = 'worker_foreground_token';
      const leaseB = 'worker_background_token';

      // Worker A acquires lease for 10 seconds
      const acquiredA = await db.syncState.tryAcquireLease(leaseA, 10_000);
      assert.ok(acquiredA, 'Worker A should acquire active lease');

      // Worker B tries to acquire lease while Worker A holds it -> must fail!
      const acquiredB = await db.syncState.tryAcquireLease(leaseB, 10_000);
      assert.equal(acquiredB, false, 'Worker B should be blocked while Worker A holds lease');

      // Worker A releases lease
      await db.syncState.releaseLease(leaseA);

      // Worker B should now successfully acquire lease
      const acquiredBAfterRelease = await db.syncState.tryAcquireLease(leaseB, 10_000);
      assert.ok(acquiredBAfterRelease, 'Worker B should acquire lease after release');
    });
  });

  describe('7. Architectural Invariant: No SQL outside src/db', () => {
    it('should confirm that zero SQL statements exist outside apps/mobile/src/db', () => {
      const srcDir = path.resolve(__dirname, '../src');
      const sqlKeywords = ['SELECT ', 'INSERT INTO ', 'UPDATE ', 'DELETE FROM ', 'CREATE TABLE '];

      function scanDir(dir: string): string[] {
        let violations: string[] = [];
        const files = fs.readdirSync(dir, { withFileTypes: true });

        for (const file of files) {
          const fullPath = path.join(dir, file.name);
          if (file.isDirectory()) {
            // Exclude src/db itself from the prohibition check
            if (fullPath.includes(path.join('src', 'db'))) {
              continue;
            }
            violations = violations.concat(scanDir(fullPath));
          } else if (file.isFile() && (file.name.endsWith('.ts') || file.name.endsWith('.tsx'))) {
            const content = fs.readFileSync(fullPath, 'utf-8');
            for (const keyword of sqlKeywords) {
              if (content.toUpperCase().includes(keyword)) {
                violations.push(`Violation in ${fullPath}: contains raw SQL keyword '${keyword}'`);
              }
            }
          }
        }

        return violations;
      }

      const violations = scanDir(srcDir);
      assert.deepEqual(violations, [], 'No raw SQL should be present outside src/db');
    });
  });
});
