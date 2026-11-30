import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, AppDatabase } from '../src/db/testing';
import { CustomerService } from '../src/services/customer.service';

describe('FE-05: Customer Management & Udhaar Ledger Tracking', () => {
  let db: AppDatabase;
  let service: CustomerService;

  beforeEach(async () => {
    db = await createTestDatabase();
    service = new CustomerService(db);
  });

  describe('1. Atomic Customer Creation & Outbox Op', () => {
    it('should create customer in SQLite and enqueue CUSTOMER_CREATE outbox op atomically', async () => {
      const id = await service.createCustomer({
        name: 'Ramesh Patel',
        phone: '9876543210',
      });

      // 1. Assert local customer row exists
      const customer = await db.customers.findById(id);
      assert.ok(customer, 'Customer should exist in SQLite');
      assert.equal(customer.name, 'Ramesh Patel');
      assert.equal(customer.phone, '9876543210');

      // 2. Assert outbox queue row was enqueued in the same transaction
      const pendingOps = await db.outbox.getPendingOps();
      assert.equal(pendingOps.length, 1);
      assert.equal(pendingOps[0]?.type, 'CUSTOMER_CREATE');

      const payload = JSON.parse(pendingOps[0]!.payload);
      assert.equal(payload.id, id);
      assert.equal(payload.name, 'Ramesh Patel');
      assert.equal(payload.phone, '9876543210');
    });

    it('should reject invalid customer inputs via Zod strict schema before touching DB', async () => {
      await assert.rejects(
        async () => {
          await service.createCustomer({
            name: '', // Empty name rejected
          });
        },
        /String must contain at least 1 character/,
      );

      // Verify no dirty row in outbox or customer table
      const count = await db.customers.count();
      assert.equal(count, 0);
      const outboxCount = await db.outbox.getPendingCount();
      assert.equal(outboxCount, 0);
    });
  });

  describe('2. Sanitized Search & Wildcard Escaping (§FE-05)', () => {
    beforeEach(async () => {
      await service.createCustomer({ name: 'Special_User', phone: '9999900000' });
      await service.createCustomer({ name: 'Special User', phone: '9999911111' });
      await service.createCustomer({ name: 'VIP 100% Cash', phone: '8888800000' });
    });

    it('should not treat _ as a wildcard when searching literal _', async () => {
      const results = await service.getCustomers('Special_User');
      assert.equal(results.length, 1);
      assert.equal(results[0]?.name, 'Special_User');
    });

    it('should not treat % as a wildcard when searching literal 100%', async () => {
      const results = await service.getCustomers('100%');
      assert.equal(results.length, 1);
      assert.equal(results[0]?.name, 'VIP 100% Cash');
    });

    it('should find customer by phone substring', async () => {
      const results = await service.getCustomers('88888');
      assert.equal(results.length, 1);
      assert.equal(results[0]?.name, 'VIP 100% Cash');
    });
  });

  describe('3. Atomic Customer Update (CUSTOMER_PATCH) with baseSeq', () => {
    it('should update customer and enqueue CUSTOMER_PATCH with cursor and deviceId', async () => {
      await db.syncState.setCursor(15);
      const deviceId = await db.syncState.getDeviceId();

      const id = await service.createCustomer({
        name: 'Sunita Sharma',
        phone: '9123456780',
      });

      await service.updateCustomer(id, {
        name: 'Sunita Gupta',
        phone: '9123456789',
      });

      const updated = await db.customers.findById(id);
      assert.equal(updated?.name, 'Sunita Gupta');
      assert.equal(updated?.phone, '9123456789');

      const pendingOps = await db.outbox.getPendingOps();
      assert.equal(pendingOps.length, 2); // CREATE + PATCH

      const patchOp = pendingOps[1]!;
      assert.equal(patchOp.type, 'CUSTOMER_PATCH');
      const patchPayload = JSON.parse(patchOp.payload);
      assert.equal(patchPayload.id, id);
      assert.equal(patchPayload.baseSeq, 15);
      assert.equal(patchPayload.deviceId, deviceId);
      assert.equal(patchPayload.fields.name, 'Sunita Gupta');
      assert.equal(patchPayload.fields.phone, '9123456789');
    });
  });

  describe('4. Atomic Soft Deletion (CUSTOMER_DELETE)', () => {
    it('should soft delete customer and enqueue CUSTOMER_DELETE outbox op', async () => {
      const id = await service.createCustomer({
        name: 'Temporary Customer',
      });

      await service.deleteCustomer(id);

      // Soft-deleted customer should not be returned by findById or getCustomers
      const customer = await db.customers.findById(id);
      assert.equal(customer, null);

      const list = await service.getCustomers();
      assert.equal(list.length, 0);

      const pendingOps = await db.outbox.getPendingOps();
      const deleteOp = pendingOps[1]!;
      assert.equal(deleteOp.type, 'CUSTOMER_DELETE');
      const deletePayload = JSON.parse(deleteOp.payload);
      assert.equal(deletePayload.id, id);
    });
  });

  describe('5. Derived Udhaar Balance Reconciliation (§4)', () => {
    it('should accurately aggregate ledger_entry movements into owed_paise', async () => {
      const id = await service.createCustomer({
        name: 'Vikram Singh',
        phone: '9811122233',
      });

      // Credit sale 1: +₹420.00 (42000 paise)
      await db.ledger.recordEntry({
        customer_id: id,
        created_by: 'owner',
        delta_paise: 42000,
        reason: 'CREDIT_SALE',
      });

      // Credit sale 2: +₹251.00 (25100 paise)
      await db.ledger.recordEntry({
        customer_id: id,
        created_by: 'owner',
        delta_paise: 25100,
        reason: 'CREDIT_SALE',
      });

      // Payment received: -₹300.00 (-30000 paise)
      await db.ledger.recordEntry({
        customer_id: id,
        created_by: 'owner',
        delta_paise: -30000,
        reason: 'PAYMENT',
      });

      // Total balance owed = 42000 + 25100 - 30000 = 37100 paise (₹371.00)
      const customers = await service.getCustomers();
      assert.equal(customers.length, 1);
      assert.equal(customers[0]?.owed_paise, 37100);
    });
  });
});
