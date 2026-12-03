import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, AppDatabase } from '../src/db/testing';
import { RecordPaymentPayloadSchema } from '@kirana/shared';
import { LedgerService } from '../src/services/ledger.service';
import { CustomerService } from '../src/services/customer.service';
import { PosService } from '../src/services/pos.service';
import { ProductService } from '../src/services/product.service';

describe('FE-09: Customer Udhaar Ledger & Payment Reconciliation', () => {
  let db: AppDatabase;
  let ledgerService: LedgerService;
  let customerService: CustomerService;
  let posService: PosService;
  let productService: ProductService;

  beforeEach(async () => {
    db = await createTestDatabase();
    ledgerService = new LedgerService(db);
    customerService = new CustomerService(db);
    posService = new PosService(db);
    productService = new ProductService(db);
  });

  describe('1. Design Sample Reconciliation Acceptance Invariant (§FE-09)', () => {
    it('should reconcile: 420 owed, plus 251 credit sale, equals 671', async () => {
      // 1. Create customer
      const custId = await customerService.createCustomer({
        name: 'Suresh Patel',
        phone: '9876500000',
      });

      // 2. Record initial owed debt: ₹420.00 (42000 paise)
      await db.ledger.recordEntry({
        customer_id: custId,
        created_by: 'owner',
        delta_paise: 42000,
        reason: 'OPENING',
        at: Date.now() - 86400000, // yesterday
      });

      let balance = await ledgerService.getCustomerBalancePaise(custId);
      assert.equal(balance, 42000, 'Initial balance must be ₹420.00 (42000 paise)');

      // 3. Create product for credit sale: ₹251.00 (25100 paise)
      const prodId = await productService.createProduct({
        name: 'Refined Oil 2L',
        unit: 'pc',
        price_paise: 25100,
        initial_stock_milli: 10000,
      });

      // 4. Perform Credit sale for ₹251.00
      const checkoutResult = await posService.executeCheckout({
        customerId: custId,
        payment: 'CREDIT',
        items: [
          {
            productId: prodId,
            qtyMilli: 1000,
            unitPricePaise: 25100,
          },
        ],
      });

      assert.equal(checkoutResult.totalPaise, 25100);

      // 5. Check reconciled balance: 420 owed + 251 credit sale = 671 owed
      balance = await ledgerService.getCustomerBalancePaise(custId);
      assert.equal(
        balance,
        67100,
        'Design sample reconciliation: 42000 + 25100 must equal exactly 67100 paise (₹671.00)',
      );

      // Verify customer list query reflects ₹671.00
      const customers = await customerService.getCustomers('Suresh');
      assert.equal(customers.length, 1);
      assert.equal(customers[0]!.owed_paise, 67100);
    });
  });

  describe('2. Record Payment (RECORD_PAYMENT Op)', () => {
    it('should record payment received, deducting customer balance and queueing valid outbox op', async () => {
      // 1. Create customer with ₹671.00 debt
      const custId = await customerService.createCustomer({
        name: 'Vikram Singh',
        phone: '9988776655',
      });

      await db.ledger.recordEntry({
        customer_id: custId,
        created_by: 'owner',
        delta_paise: 67100, // ₹671.00
        reason: 'CREDIT_SALE',
      });

      assert.equal(await ledgerService.getCustomerBalancePaise(custId), 67100);

      // 2. Customer pays in full: ₹671.00 (67100 paise)
      const paymentResult = await ledgerService.recordPayment({
        customerId: custId,
        amountPaise: 67100,
        refId: 'UPI-REF-99238',
      });

      assert.ok(paymentResult.entryId);
      assert.ok(paymentResult.opId);
      assert.equal(paymentResult.newBalancePaise, 0);

      // 3. Verify ledger entry row in SQLite has negative delta (-67100)
      const entries = await db.ledger.getEntriesForCustomer(custId);
      const paymentEntry = entries.find((e) => e.id === paymentResult.entryId);
      assert.ok(paymentEntry);
      assert.equal(paymentEntry.delta_paise, -67100);
      assert.equal(paymentEntry.reason, 'PAYMENT');
      assert.equal(paymentEntry.ref_id, 'UPI-REF-99238');

      // 4. Verify balance is completely settled (0 paise)
      const finalBalance = await ledgerService.getCustomerBalancePaise(custId);
      assert.equal(finalBalance, 0, 'Customer balance should be settled to 0');

      // 5. Verify RECORD_PAYMENT outbox op exists and conforms to shared contract
      const pendingOps = await db.outbox.getPendingOps();
      const op = pendingOps.find((o) => o.op_id === paymentResult.opId);
      assert.ok(op);
      assert.equal(op.type, 'RECORD_PAYMENT');

      const payload = JSON.parse(op.payload);
      const validated = RecordPaymentPayloadSchema.parse(payload);
      assert.equal(validated.id, paymentResult.entryId);
      assert.equal(validated.customer_id, custId);
      assert.equal(validated.amount_paise, 67100);
      assert.equal(validated.ref_id, 'UPI-REF-99238');
    });

    it('should reject non-positive payment amounts', async () => {
      const custId = await customerService.createCustomer({ name: 'Test' });

      await assert.rejects(
        async () => {
          await ledgerService.recordPayment({
            customerId: custId,
            amountPaise: 0,
          });
        },
        /Payment amount must be greater than zero/,
      );

      await assert.rejects(
        async () => {
          await ledgerService.recordPayment({
            customerId: custId,
            amountPaise: -500,
          });
        },
        /Payment amount must be greater than zero/,
      );
    });
  });

  describe('3. Chronological Running Balance Calculation', () => {
    it('should calculate correct running balances for ledger timeline view', async () => {
      const custId = await customerService.createCustomer({
        name: 'Anjali Sharma',
        phone: '9811223344',
      });

      const now = Date.now();

      // Transaction 1: Opening credit debt ₹500 (50000 paise)
      await db.ledger.recordEntry({
        customer_id: custId,
        created_by: 'owner',
        delta_paise: 50000,
        reason: 'OPENING',
        at: now - 3000,
      });

      // Transaction 2: Partial payment ₹200 (20000 paise)
      await ledgerService.recordPayment({
        customerId: custId,
        amountPaise: 20000,
        at: now - 2000,
      });

      // Transaction 3: Additional credit sale ₹150 (15000 paise)
      await db.ledger.recordEntry({
        customer_id: custId,
        created_by: 'owner',
        delta_paise: 15000,
        reason: 'CREDIT_SALE',
        at: now - 1000,
      });

      // Fetch running ledger (returned descending: most recent first)
      const ledger = await ledgerService.getCustomerLedgerWithRunningBalance(custId);
      assert.equal(ledger.length, 3);

      // Most recent (Tx 3): +150, running balance = 45000 (₹450)
      assert.equal(ledger[0]!.reason, 'CREDIT_SALE');
      assert.equal(ledger[0]!.delta_paise, 15000);
      assert.equal(ledger[0]!.runningBalancePaise, 45000);

      // Middle (Tx 2): -200, running balance = 30000 (₹300)
      assert.equal(ledger[1]!.reason, 'PAYMENT');
      assert.equal(ledger[1]!.delta_paise, -20000);
      assert.equal(ledger[1]!.runningBalancePaise, 30000);

      // Oldest (Tx 1): +500, running balance = 50000 (₹500)
      assert.equal(ledger[2]!.reason, 'OPENING');
      assert.equal(ledger[2]!.delta_paise, 50000);
      assert.equal(ledger[2]!.runningBalancePaise, 50000);
    });
  });
});
