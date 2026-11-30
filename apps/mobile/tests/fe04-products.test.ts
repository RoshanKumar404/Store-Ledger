import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, AppDatabase } from '../src/db/testing';
import { ProductService } from '../src/services/product.service';

describe('FE-04: Products & Inventory Management', () => {
  let db: AppDatabase;
  let service: ProductService;

  beforeEach(async () => {
    db = await createTestDatabase();
    service = new ProductService(db);
  });

  describe('1. Atomic Product Creation & Outbox Op', () => {
    it('should create product in SQLite and enqueue PRODUCT_CREATE outbox op atomically', async () => {
      const id = await service.createProduct({
        name: 'Tata Salt 1kg',
        unit: 'kg',
        price_paise: 2800, // ₹28.00
        low_stock_milli: 10000, // 10 kg
        barcode: '8901234567890',
      });

      // 1. Assert local product row exists
      const product = await db.products.findById(id);
      assert.ok(product, 'Product should exist in SQLite');
      assert.equal(product.name, 'Tata Salt 1kg');
      assert.equal(product.unit, 'kg');
      assert.equal(product.price_paise, 2800);
      assert.equal(product.low_stock_milli, 10000);
      assert.equal(product.barcode, '8901234567890');

      // 2. Assert outbox queue row was enqueued in the same transaction
      const pendingOps = await db.outbox.getPendingOps();
      assert.equal(pendingOps.length, 1);
      assert.equal(pendingOps[0]?.type, 'PRODUCT_CREATE');

      const payload = JSON.parse(pendingOps[0]!.payload);
      assert.equal(payload.id, id);
      assert.equal(payload.name, 'Tata Salt 1kg');
      assert.equal(payload.price_paise, 2800);
    });

    it('should create product with initial stock and enqueue ADD_STOCK atomically', async () => {
      const id = await service.createProduct({
        name: 'Fortune Oil 1L',
        unit: 'l',
        price_paise: 15000,
        initial_stock_milli: 25000, // 25 litres
      });

      assert.ok(id, 'Product ID should be generated');
      const prods = await service.getProducts();
      assert.equal(prods.length, 1);
      assert.equal(prods[0]!.stock_milli, 25000);

      const pendingOps = await db.outbox.getPendingOps();
      assert.equal(pendingOps.length, 2);
      assert.equal(pendingOps[0]!.type, 'PRODUCT_CREATE');
      assert.equal(pendingOps[1]!.type, 'ADD_STOCK');
    });

    it('should reject invalid product inputs via Zod strict schema before touching DB', async () => {
      await assert.rejects(
        async () => {
          await service.createProduct({
            name: '', // Empty name rejected
            unit: 'pc',
            price_paise: 100,
          });
        },
        /String must contain at least 1 character/,
      );

      // Verify no dirty row in outbox or product table
      const count = await db.products.count();
      assert.equal(count, 0);
      const outboxCount = await db.outbox.getPendingCount();
      assert.equal(outboxCount, 0);
    });
  });

  describe('2. Sanitized Search & Wildcard Escaping (§FE-04)', () => {
    beforeEach(async () => {
      await service.createProduct({ name: 'Pure 100% Ghee', unit: 'kg', price_paise: 65000 });
      await service.createProduct({ name: 'Standard Ghee 500g', unit: 'kg', price_paise: 32000 });
      await service.createProduct({ name: 'Special_Butter', unit: 'pc', price_paise: 5000 });
      await service.createProduct({ name: 'Special Butter', unit: 'pc', price_paise: 5000 });
    });

    it('should not treat % as a wildcard when searching literal 100%', async () => {
      const results = await service.getProducts('100%');
      assert.equal(results.length, 1);
      assert.equal(results[0]?.name, 'Pure 100% Ghee');
    });

    it('should not treat _ as a wildcard when searching literal _', async () => {
      const results = await service.getProducts('Special_Butter');
      assert.equal(results.length, 1);
      assert.equal(results[0]?.name, 'Special_Butter');
    });

    it('should find partial substring case-insensitively', async () => {
      const results = await service.getProducts('ghee');
      assert.equal(results.length, 2);
    });
  });

  describe('3. Atomic Product Update (PRODUCT_PATCH) with baseSeq', () => {
    it('should update product and enqueue PRODUCT_PATCH with cursor and deviceId', async () => {
      await db.syncState.setCursor(42);
      const deviceId = await db.syncState.getDeviceId();

      const id = await service.createProduct({
        name: 'Aashirvaad Atta 5kg',
        unit: 'kg',
        price_paise: 25000,
      });

      await service.updateProduct(id, {
        price_paise: 26000,
      });

      const updated = await db.products.findById(id);
      assert.equal(updated?.price_paise, 26000);

      const pendingOps = await db.outbox.getPendingOps();
      assert.equal(pendingOps.length, 2); // CREATE + PATCH

      const patchOp = pendingOps[1]!;
      assert.equal(patchOp.type, 'PRODUCT_PATCH');
      const patchPayload = JSON.parse(patchOp.payload);
      assert.equal(patchPayload.id, id);
      assert.equal(patchPayload.baseSeq, 42);
      assert.equal(patchPayload.deviceId, deviceId);
      assert.equal(patchPayload.fields.price_paise, 26000);
    });

    it('should add stock quantity when add_stock_milli is specified', async () => {
      const id = await service.createProduct({
        name: 'Maggi Noodles',
        unit: 'pc',
        price_paise: 1400,
        initial_stock_milli: 10000, // 10 packets
      });

      await service.updateProduct(id, {
        add_stock_milli: 15000, // +15 packets
      });

      const prods = await service.getProducts();
      const maggi = prods.find((p) => p.id === id);
      assert.equal(maggi!.stock_milli, 25000); // 10 + 15 = 25
    });
  });

  describe('4. Atomic Soft Deletion (PRODUCT_DELETE)', () => {
    it('should soft delete product and enqueue PRODUCT_DELETE outbox op', async () => {
      const id = await service.createProduct({
        name: 'Discontinued Biscuit',
        unit: 'pc',
        price_paise: 1000,
      });

      await service.deleteProduct(id);

      // Soft-deleted products should not be returned by findById or getProducts
      const product = await db.products.findById(id);
      assert.equal(product, null);

      const list = await service.getProducts();
      assert.equal(list.length, 0);

      const pendingOps = await db.outbox.getPendingOps();
      const deleteOp = pendingOps[1]!;
      assert.equal(deleteOp.type, 'PRODUCT_DELETE');
      const deletePayload = JSON.parse(deleteOp.payload);
      assert.equal(deletePayload.id, id);
    });
  });

  describe('5. Derived Stock and Low-Stock Filter', () => {
    it('should calculate derived stock from stock movements and filter low stock accurately', async () => {
      const prodA = await service.createProduct({
        name: 'Sugar 1kg',
        unit: 'kg',
        price_paise: 4500,
        low_stock_milli: 5000, // Alert threshold: 5 kg
      });

      const prodB = await service.createProduct({
        name: 'Rice 1kg',
        unit: 'kg',
        price_paise: 6000,
        low_stock_milli: 10000, // Alert threshold: 10 kg
      });

      // Restock prodA with 3 kg (3000 milli) -> BELOW threshold of 5 kg -> LOW STOCK
      await db.stock.recordMovement({
        product_id: prodA,
        created_by: 'owner',
        delta_milli: 3000,
        reason: 'PURCHASE',
      });

      // Restock prodB with 20 kg (20000 milli) -> ABOVE threshold of 10 kg -> HEALTHY
      await db.stock.recordMovement({
        product_id: prodB,
        created_by: 'owner',
        delta_milli: 20000,
        reason: 'PURCHASE',
      });

      // Filter all products
      const all = await service.getProducts();
      assert.equal(all.length, 2);

      // Filter low stock only
      const lowStock = await service.getProducts(undefined, true);
      assert.equal(lowStock.length, 1);
      assert.equal(lowStock[0]?.id, prodA);
      assert.equal(lowStock[0]?.stock_milli, 3000);
    });
  });
});
