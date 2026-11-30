import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { createTestDatabase, AppDatabase } from '../src/db/testing';
import { SettingsService } from '../src/services/settings.service';
import { generateUuid } from '../src/db/utils/id-generator';

describe('FE-11: Settings, Outbox-Aware Logout & Account Deletion', () => {
  let db: AppDatabase;
  let settingsService: SettingsService;

  beforeEach(async () => {
    db = await createTestDatabase();
    settingsService = new SettingsService(db);
  });

  describe('1. Logout Blocked While Ops Pending (§FE-11 Acceptance Invariant)', () => {
    it('should permit logout when outbox has zero pending operations', async () => {
      const validation = await settingsService.validateLogout();
      assert.equal(validation.allowed, true);
      assert.equal(validation.pendingCount, 0);
    });

    it('should strictly block logout when outbox contains pending operations', async () => {
      // Enqueue 2 pending ops into outbox
      await db.outbox.enqueue({
        op_id: generateUuid(),
        type: 'CREATE_SALE',
        payload: { saleId: generateUuid() },
      });
      await db.outbox.enqueue({
        op_id: generateUuid(),
        type: 'ADD_STOCK',
        payload: { productId: generateUuid(), qtyMilli: 5000 },
      });

      const validation = await settingsService.validateLogout();
      assert.equal(validation.allowed, false, 'Logout must be blocked when pending ops exist');
      assert.equal(validation.pendingCount, 2);
      assert.ok(
        validation.reason?.includes('2 unsynced operations'),
        'Reason must clearly mention the pending ops count',
      );

      // Attempting to execute safe logout should throw
      await assert.rejects(
        async () => {
          await settingsService.executeSafeLogout();
        },
        {
          name: 'Error',
          message: /2 unsynced operations pending in outbox/,
        },
      );
    });

    it('should allow logout after pending operations are processed or marked applied', async () => {
      const opId = generateUuid();
      await db.outbox.enqueue({
        op_id: opId,
        type: 'RECORD_PAYMENT',
        payload: { amountPaise: 5000 },
      });

      let validation = await settingsService.validateLogout();
      assert.equal(validation.allowed, false);

      // Simulate sync engine marking op applied
      await db.outbox.markApplied(opId);

      validation = await settingsService.validateLogout();
      assert.equal(validation.allowed, true);
      assert.equal(validation.pendingCount, 0);
    });
  });

  describe('2. Account Deletion & Complete Local Database Wipe (§FE-11 / §BE-06)', () => {
    it('should completely purge all local database records across all tables on wipeAllData', async () => {
      const customerId = generateUuid();
      const productId = generateUuid();
      const userId = generateUuid();

      // Seed data into multiple tables
      await db.customers.upsert({
        id: customerId,
        name: 'Sharma Kirana',
        phone: '9811223344',
      });

      await db.products.upsert({
        id: productId,
        name: 'Fortune Mustard Oil 1L',
        unit: 'pc',
        price_paise: 16000,
        low_stock_milli: 3000,
      });

      await db.stock.recordMovement({
        product_id: productId,
        created_by: userId,
        delta_milli: 10000,
        reason: 'PURCHASE',
      });

      await db.sales.executeCheckout({
        customerId,
        createdBy: userId,
        payment: 'CREDIT',
        items: [
          {
            productId,
            qtyMilli: 1000,
            unitPricePaise: 16000,
          },
        ],
      });

      // Verify records exist before wipe
      const productCountBefore = await db.products.count();
      const customerCountBefore = await db.customers.count();
      const pendingOutboxBefore = await db.outbox.getPendingCount();

      assert.equal(productCountBefore, 1);
      assert.equal(customerCountBefore, 1);
      assert.ok(pendingOutboxBefore > 0);

      // Execute wipe
      await db.wipeAllData();

      // Verify all tables are completely empty
      const productCountAfter = await db.products.count();
      const customerCountAfter = await db.customers.count();
      const recentSalesAfter = await db.sales.findRecent(10);
      const pendingOutboxAfter = await db.outbox.getPendingCount();

      assert.equal(productCountAfter, 0, 'Products should be empty');
      assert.equal(customerCountAfter, 0, 'Customers should be empty');
      assert.equal(recentSalesAfter.length, 0, 'Sales should be empty');
      assert.equal(pendingOutboxAfter, 0, 'Outbox should be empty');
    });
  });

  describe('3. Sync Health Diagnostic Inspection (§FE-11)', () => {
    it('should return accurate device UUID, cursor, and pending outbox operations for 5-tap developer console', async () => {
      await db.syncState.setCursor(42);
      const deviceId = await db.syncState.getDeviceId();

      const opId = generateUuid();
      await db.outbox.enqueue({
        op_id: opId,
        type: 'CUSTOMER_CREATE',
        payload: { name: 'Sunil Verma', phone: '9123456789' },
      });

      const report = await settingsService.getSyncHealthReport();

      assert.equal(report.deviceId, deviceId);
      assert.equal(report.cursor, 42);
      assert.equal(report.pendingCount, 1);
      assert.equal(report.pendingOps.length, 1);
      assert.equal(report.pendingOps[0]!.op_id, opId);
      assert.equal(report.pendingOps[0]!.type, 'CUSTOMER_CREATE');
    });
  });
});
