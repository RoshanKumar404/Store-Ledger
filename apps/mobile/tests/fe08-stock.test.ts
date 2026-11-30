import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, AppDatabase } from '../src/db/testing';
import { AddStockPayloadSchema, StockCountPayloadSchema } from '@kirana/shared';
import { StockService } from '../src/services/stock.service';
import { ProductService } from '../src/services/product.service';
import { PosService } from '../src/services/pos.service';
import { generateUuid } from '../src/db/utils/id-generator';

describe('FE-08: Derived Stock, Stock Sheets & Count Invariants', () => {
  let db: AppDatabase;
  let stockService: StockService;
  let productService: ProductService;
  let posService: PosService;

  beforeEach(async () => {
    db = await createTestDatabase();
    stockService = new StockService(db);
    productService = new ProductService(db);
    posService = new PosService(db);
  });

  describe('1. Derived Stock Aggregation (§4)', () => {
    it('should equal the exact hand-calculated sum after opening stock, sales, and stock-in', async () => {
      // 1. Create product with 10,000 milli (10 kg) opening stock
      const prodId = await productService.createProduct({
        name: 'Basmati Rice Premium',
        unit: 'kg',
        price_paise: 9500, // ₹95.00/kg
        initial_stock_milli: 10000,
      });

      let currentStock = await stockService.getCurrentStock(prodId);
      assert.equal(currentStock, 10000);

      // 2. Perform Sale 1: Sell 2.500 kg (-2500 milli)
      await posService.executeCheckout({
        customerId: null,
        payment: 'CASH',
        items: [{ productId: prodId, qtyMilli: 2500, unitPricePaise: 9500 }],
      });

      currentStock = await stockService.getCurrentStock(prodId);
      assert.equal(currentStock, 7500);

      // 3. Perform Sale 2: Sell 1.250 kg (-1250 milli)
      await posService.executeCheckout({
        customerId: null,
        payment: 'UPI',
        items: [{ productId: prodId, qtyMilli: 1250, unitPricePaise: 9500 }],
      });

      currentStock = await stockService.getCurrentStock(prodId);
      assert.equal(currentStock, 6250);

      // 4. Record Stock-In: Supplier delivery of 15.000 kg (+15000 milli)
      const stockInResult = await stockService.addStock({
        productId: prodId,
        deltaMilli: 15000,
        reason: 'PURCHASE',
      });

      assert.equal(stockInResult.newStockMilli, 21250);

      // 5. Verify final hand-calculated balance: 10000 - 2500 - 1250 + 15000 = 21250
      currentStock = await stockService.getCurrentStock(prodId);
      assert.equal(currentStock, 21250);

      // 6. Verify product listing query also derives 21250 milli
      const products = await productService.getProducts('Basmati');
      assert.equal(products.length, 1);
      assert.equal(products[0]!.stock_milli, 21250);
    });

    it('should ignore stock movements marked REJECTED in movement_review table', async () => {
      const prodId = await productService.createProduct({
        name: 'Sugar M-30',
        unit: 'kg',
        price_paise: 4200,
        initial_stock_milli: 5000, // 5 kg
      });

      // Add a stock movement of 20,000 milli
      const { movementId } = await stockService.addStock({
        productId: prodId,
        deltaMilli: 20000,
        reason: 'PURCHASE',
      });

      assert.equal(await stockService.getCurrentStock(prodId), 25000);

      // Simulate a supervisor review rejecting this 20,000 milli movement
      await db.driver.runAsync(
        `
        INSERT INTO movement_review (movement_id, decision, reviewed_by, reviewed_at, note)
        VALUES (?, 'REJECTED', ?, ?, 'Duplicate delivery bill entered by mistake');
        `,
        [movementId, generateUuid(), Date.now()],
      );

      // Derived stock must dynamically exclude the rejected movement, returning to 5000
      const stockAfterRejection = await stockService.getCurrentStock(prodId);
      assert.equal(stockAfterRejection, 5000);
    });
  });

  describe('2. Atomic Stock-In (ADD_STOCK Op)', () => {
    it('should commit positive stock movement and valid ADD_STOCK outbox op atomically', async () => {
      const prodId = await productService.createProduct({
        name: 'Chana Dal 1kg',
        unit: 'pc',
        price_paise: 8800,
      });

      const result = await stockService.addStock({
        productId: prodId,
        deltaMilli: 25000, // 25 pcs
        reason: 'PURCHASE',
      });

      assert.ok(result.movementId);
      assert.ok(result.opId);
      assert.equal(result.newStockMilli, 25000);

      // Verify movement row exists in SQLite
      const movements = await stockService.getStockHistory(prodId);
      assert.equal(movements.length, 1);
      assert.equal(movements[0]!.id, result.movementId);
      assert.equal(movements[0]!.delta_milli, 25000);
      assert.equal(movements[0]!.reason, 'PURCHASE');

      // Verify outbox op exists and conforms to shared contract
      const pendingOps = await db.outbox.getPendingOps();
      const addStockOp = pendingOps.find((op) => op.op_id === result.opId);
      assert.ok(addStockOp);
      assert.equal(addStockOp.type, 'ADD_STOCK');

      const parsedPayload = JSON.parse(addStockOp.payload);
      const validatedPayload = AddStockPayloadSchema.parse(parsedPayload);
      assert.equal(validatedPayload.id, result.movementId);
      assert.equal(validatedPayload.product_id, prodId);
      assert.equal(validatedPayload.delta_milli, 25000);
      assert.equal(validatedPayload.reason, 'PURCHASE');
    });

    it('should reject non-positive stock-in quantities', async () => {
      const prodId = generateUuid();
      await assert.rejects(
        async () => {
          await stockService.addStock({
            productId: prodId,
            deltaMilli: 0,
          });
        },
        /Stock quantity must be greater than zero/,
      );

      await assert.rejects(
        async () => {
          await stockService.addStock({
            productId: prodId,
            deltaMilli: -500,
          });
        },
        /Stock quantity must be greater than zero/,
      );
    });
  });

  describe('3. Stock Count Sheet Invariant (§6.2, §FE-08)', () => {
    it('should enqueue STOCK_COUNT with countedMilli and NEVER write a client-computed delta', async () => {
      // 1. Create product with current local stock = 10,000 milli (10 pcs)
      const prodId = await productService.createProduct({
        name: 'Maggi 2-Minute Noodles',
        unit: 'pc',
        price_paise: 1400,
        initial_stock_milli: 10000,
      });

      const initialStock = await stockService.getCurrentStock(prodId);
      assert.equal(initialStock, 10000);

      const movementsBefore = await stockService.getStockHistory(prodId);
      const initialMovementCount = movementsBefore.length;

      // 2. Kirana owner counts 14 packs on the shelf (countedMilli = 14000)
      const countResult = await stockService.recordStockCount({
        productId: prodId,
        countedMilli: 14000,
      });

      assert.ok(countResult.opId);
      assert.equal(countResult.countedMilli, 14000);

      // 3. CRITICAL INVARIANT: No delta is written to SQLite stock_movement table!
      // The server will calculate delta = countedMilli - serverSum when it applies the op.
      const movementsAfter = await stockService.getStockHistory(prodId);
      assert.equal(
        movementsAfter.length,
        initialMovementCount,
        'Stock count MUST NEVER insert a client-computed delta into stock_movement table',
      );

      // Local derived stock remains untouched until server confirms via pull
      const stockAfterCount = await stockService.getCurrentStock(prodId);
      assert.equal(stockAfterCount, 10000);

      // 4. Verify outbox payload contains ONLY productId and countedMilli (no delta)
      const pendingOps = await db.outbox.getPendingOps();
      const countOp = pendingOps.find((op) => op.op_id === countResult.opId);
      assert.ok(countOp);
      assert.equal(countOp.type, 'STOCK_COUNT');

      const parsedPayload = JSON.parse(countOp.payload);
      const validatedPayload = StockCountPayloadSchema.parse(parsedPayload);
      assert.equal(validatedPayload.productId, prodId);
      assert.equal(validatedPayload.countedMilli, 14000);

      // Ensure no 'delta' or 'delta_milli' property exists on payload
      assert.equal((parsedPayload as any).delta_milli, undefined);
      assert.equal((parsedPayload as any).delta, undefined);
    });

    it('should reject negative counted quantities', async () => {
      await assert.rejects(
        async () => {
          await stockService.recordStockCount({
            productId: generateUuid(),
            countedMilli: -100,
          });
        },
        /Counted stock quantity cannot be negative/,
      );
    });
  });

  describe('4. Negative Stock Warning & Boundary Conditions (§6.5)', () => {
    it('should support negative stock when offline sales exceed stock and flag warning', async () => {
      // Create product with only 1 unit (1000 milli)
      const prodId = await productService.createProduct({
        name: 'Amul Butter 100g',
        unit: 'pc',
        price_paise: 5800,
        initial_stock_milli: 1000,
      });

      // Sell 3 units (3000 milli) -> derived stock becomes -2000 milli (-2 units)
      await posService.executeCheckout({
        customerId: null,
        payment: 'CASH',
        items: [{ productId: prodId, qtyMilli: 3000, unitPricePaise: 5800 }],
      });

      const derivedStock = await stockService.getCurrentStock(prodId);
      assert.equal(derivedStock, -2000, 'Derived stock must be -2000 milli');

      // Product query retrieves negative stock accurately
      const products = await productService.getProducts('Amul Butter');
      assert.equal(products.length, 1);
      assert.equal(products[0]!.stock_milli, -2000);
      assert.ok(products[0]!.stock_milli < 0, 'Negative stock detected for UI warning badge');
    });
  });
});
