import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, AppDatabase } from '../src/db/testing';
import { CreateSalePayloadSchema, calculateLineTotal, calculateSaleTotal } from '@kirana/shared';
import { PosService } from '../src/services/pos.service';
import { ProductService } from '../src/services/product.service';
import { CustomerService } from '../src/services/customer.service';

describe('FE-07: Checkout Sheet & Atomic Sale Processing', () => {
  let db: AppDatabase;
  let posService: PosService;
  let productService: ProductService;
  let customerService: CustomerService;

  beforeEach(async () => {
    db = await createTestDatabase();
    posService = new PosService(db);
    productService = new ProductService(db);
    customerService = new CustomerService(db);
  });

  describe('1. Cash Checkout Processing', () => {
    it('should complete cash checkout atomically writing sale, items, stock movements, and outbox op', async () => {
      // 1. Create a product with initial stock
      const prodId = await productService.createProduct({
        name: 'Aashirvaad Atta 5kg',
        unit: 'pc',
        price_paise: 27500, // ₹275.00
        initial_stock_milli: 10000, // 10 pcs
      });

      // 2. Perform Cash checkout for 2 bags of Atta
      const result = await posService.executeCheckout({
        customerId: null,
        payment: 'CASH',
        items: [
          {
            productId: prodId,
            qtyMilli: 2000, // 2 pcs
            unitPricePaise: 27500,
          },
        ],
      });

      assert.equal(result.totalPaise, 55000); // ₹550.00
      assert.equal(result.itemsCount, 1);
      assert.ok(result.saleId);
      assert.ok(result.opId);

      // 3. Verify Sale record
      const savedSale = await db.sales.findById(result.saleId);
      assert.ok(savedSale);
      assert.equal(savedSale.total_paise, 55000);
      assert.equal(savedSale.payment, 'CASH');
      assert.equal(savedSale.customer_id, null);
      assert.equal(savedSale.items.length, 1);
      assert.equal(savedSale.items[0]!.qty_milli, 2000);
      assert.equal(savedSale.items[0]!.line_total_paise, 55000);

      // 4. Verify stock deducted from 10000 to 8000
      const remainingStock = await db.stock.getCurrentStockMilli(prodId);
      assert.equal(remainingStock, 8000);

      // 5. Verify no Udhaar ledger entry was created for Cash sale
      const ledgerEntries = await db.ledger.getEntriesForCustomer(prodId);
      assert.equal(ledgerEntries.length, 0);

      // 6. Verify Outbox contains valid CREATE_SALE op
      const pendingOps = await db.outbox.getPendingOps();
      const saleOp = pendingOps.find((op) => op.type === 'CREATE_SALE');
      assert.ok(saleOp);
      assert.equal(saleOp.op_id, result.opId);

      // 7. Verify outbox payload passes shared Zod schema
      const payload = JSON.parse(saleOp.payload);
      const validated = CreateSalePayloadSchema.parse(payload);
      assert.equal(validated.sale.id, result.saleId);
      assert.equal(validated.sale.payment, 'CASH');
      assert.equal(validated.sale.total_paise, 55000);
      assert.equal(validated.items.length, 1);
      assert.equal(validated.movements.length, 1);
      assert.equal(validated.movements[0]!.delta_milli, -2000);
      assert.equal(validated.ledger_entry, null);
    });
  });

  describe('2. UPI Checkout Processing', () => {
    it('should complete UPI checkout and record payment mode correctly in sale and outbox payload', async () => {
      const prodId = await productService.createProduct({
        name: 'Fortune Mustard Oil 1L',
        unit: 'l',
        price_paise: 14500, // ₹145.00
        initial_stock_milli: 5000, // 5 L
      });

      const result = await posService.executeCheckout({
        customerId: null,
        payment: 'UPI',
        items: [
          {
            productId: prodId,
            qtyMilli: 1000, // 1 L
            unitPricePaise: 14500,
          },
        ],
      });

      assert.equal(result.totalPaise, 14500);

      const savedSale = await db.sales.findById(result.saleId);
      assert.ok(savedSale);
      assert.equal(savedSale.payment, 'UPI');

      const saleOp = (await db.outbox.getPendingOps()).find((op) => op.type === 'CREATE_SALE');
      assert.ok(saleOp);
      const validated = CreateSalePayloadSchema.parse(JSON.parse(saleOp.payload));
      assert.equal(validated.sale.payment, 'UPI');
      assert.equal(validated.ledger_entry, null);
    });
  });

  describe('3. Credit (Udhaar) Checkout & Customer Balance Tracking', () => {
    it('should complete Credit sale with customer, creating ledger_entry and updating customer owed balance', async () => {
      // 1. Create customer
      const custId = await customerService.createCustomer({
        name: 'Ramesh Sharma',
        phone: '9876543210',
      });

      // 2. Create product
      const prodId = await productService.createProduct({
        name: 'Tata Tea Gold 500g',
        unit: 'pc',
        price_paise: 31000, // ₹310.00
        initial_stock_milli: 8000,
      });

      // 3. Checkout with CREDIT
      const result = await posService.executeCheckout({
        customerId: custId,
        payment: 'CREDIT',
        items: [
          {
            productId: prodId,
            qtyMilli: 1000, // 1 pc
            unitPricePaise: 31000,
          },
        ],
      });

      assert.equal(result.totalPaise, 31000);

      // 4. Verify Udhaar balance for Ramesh Sharma equals ₹310.00 (31000 paise)
      const balancePaise = await db.ledger.getCustomerBalancePaise(custId);
      assert.equal(balancePaise, 31000);

      // 5. Verify customer profile reflects updated owed balance
      const customers = await customerService.getCustomers('Ramesh');
      const customerWithBal = customers.find((c) => c.id === custId);
      assert.ok(customerWithBal);
      assert.equal(customerWithBal.owed_paise, 31000);

      // 6. Verify ledger history has CREDIT_SALE entry
      const history = await db.ledger.getEntriesForCustomer(custId);
      assert.equal(history.length, 1);
      assert.equal(history[0]!.reason, 'CREDIT_SALE');
      assert.equal(history[0]!.delta_paise, 31000);
      assert.equal(history[0]!.ref_id, result.saleId);

      // 7. Verify outbox payload includes ledger_entry
      const saleOp = (await db.outbox.getPendingOps()).find((op) => op.type === 'CREATE_SALE');
      assert.ok(saleOp);
      const validated = CreateSalePayloadSchema.parse(JSON.parse(saleOp.payload));
      assert.ok(validated.ledger_entry);
      assert.equal(validated.ledger_entry.customer_id, custId);
      assert.equal(validated.ledger_entry.delta_paise, 31000);
      assert.equal(validated.ledger_entry.reason, 'CREDIT_SALE');
    });

    it('should reject Credit sale without a customer and rollback completely leaving zero rows', async () => {
      const prodId = await productService.createProduct({
        name: 'Surf Excel 1kg',
        unit: 'pc',
        price_paise: 13000,
        initial_stock_milli: 5000,
      });

      // Attempt Credit sale with customerId = null
      await assert.rejects(
        async () => {
          await posService.executeCheckout({
            customerId: null,
            payment: 'CREDIT',
            items: [
              {
                productId: prodId,
                qtyMilli: 1000,
                unitPricePaise: 13000,
              },
            ],
          });
        },
        (err: Error) => {
          assert.match(err.message, /Credit sales require a valid customer/);
          return true;
        },
      );

      // Verify complete rollback: zero sales exist
      const recentSales = await db.sales.findRecent();
      assert.equal(recentSales.length, 0);

      // Stock remains untouched at 5000 milli
      const stock = await db.stock.getCurrentStockMilli(prodId);
      assert.equal(stock, 5000);

      // No CREATE_SALE outbox op created
      const saleOps = (await db.outbox.getPendingOps()).filter((op) => op.type === 'CREATE_SALE');
      assert.equal(saleOps.length, 0);
    });
  });

  describe('4. Math Recomputation & Multi-Item Line Totals (§3 Rule 8)', () => {
    it('should calculate fractional quantities with round-half-up and exact sale total sum', async () => {
      const p1Id = await productService.createProduct({
        name: 'Sugar M-30',
        unit: 'kg',
        price_paise: 4200, // ₹42.00/kg
        initial_stock_milli: 50000,
      });
      const p2Id = await productService.createProduct({
        name: 'Loose Jeera',
        unit: 'kg',
        price_paise: 28000, // ₹280.00/kg
        initial_stock_milli: 10000,
      });

      // Item 1: 0.350 kg Sugar @ ₹42.00/kg -> floor((350 * 4200 + 500)/1000) = 1470 paise (₹14.70)
      // Item 2: 0.125 kg Jeera @ ₹280.00/kg -> floor((125 * 28000 + 500)/1000) = 3500 paise (₹35.00)
      const expectedLine1 = calculateLineTotal(350, 4200); // 1470
      const expectedLine2 = calculateLineTotal(125, 28000); // 3500
      const expectedTotal = calculateSaleTotal([
        { lineTotalPaise: expectedLine1 },
        { lineTotalPaise: expectedLine2 },
      ]); // 4970 paise = ₹49.70

      assert.equal(expectedLine1, 1470);
      assert.equal(expectedLine2, 3500);
      assert.equal(expectedTotal, 4970);

      const result = await posService.executeCheckout({
        customerId: null,
        payment: 'CASH',
        items: [
          { productId: p1Id, qtyMilli: 350, unitPricePaise: 4200 },
          { productId: p2Id, qtyMilli: 125, unitPricePaise: 28000 },
        ],
      });

      assert.equal(result.totalPaise, 4970);
      assert.equal(result.itemsCount, 2);

      const sale = await db.sales.findById(result.saleId);
      assert.ok(sale);
      assert.equal(sale.total_paise, 4970);
      assert.equal(sale.items.length, 2);
      assert.equal(sale.items[0]!.line_total_paise, 1470);
      assert.equal(sale.items[1]!.line_total_paise, 3500);

      // Verify stock movements
      const p1Stock = await db.stock.getCurrentStockMilli(p1Id);
      const p2Stock = await db.stock.getCurrentStockMilli(p2Id);
      assert.equal(p1Stock, 50000 - 350);
      assert.equal(p2Stock, 10000 - 125);
    });
  });
});
