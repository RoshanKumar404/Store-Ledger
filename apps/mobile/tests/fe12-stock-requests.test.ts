import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, AppDatabase } from '../src/db/testing';
import { ProductService } from '../src/services/product.service';
import { StockRequestService } from '../src/services/stock-request.service';

describe('FE-12: Employee Stock Update Requests & Owner Approval', () => {
  let db: AppDatabase;
  let productService: ProductService;
  let requestService: StockRequestService;

  beforeEach(async () => {
    db = await createTestDatabase();
    productService = new ProductService(db);
    requestService = new StockRequestService(db);
  });

  it('should keep live stock unchanged when employee submits a pending request, then update stock on owner approval', async () => {
    const prodId = await productService.createProduct({
      name: 'Fortune Oil 15L Tin',
      unit: 'pc',
      price_paise: 210000,
      initial_stock_milli: 10000, // 10 tins
    });

    const req = await requestService.submitRequest({
      productId: prodId,
      productName: 'Fortune Oil 15L Tin',
      productUnit: 'pc',
      requestedBy: 'emp-1',
      requestedByName: 'Ramesh',
      deltaMilli: 25000, // +25 tins
      reason: 'PURCHASE',
      note: 'Unloaded from truck',
    });

    assert.equal(req.status, 'PENDING');
    assert.equal(await requestService.getPendingCount(), 1);

    // Live stock MUST remain 10000 until owner approves
    const stockBefore = await db.stock.getCurrentStockMilli(prodId);
    assert.equal(stockBefore, 10000);

    // Outbox should have PRODUCT_CREATE + STOCK_REQUEST_CREATE
    const pendingOps = await db.outbox.getPendingOps(10);
    assert.ok(pendingOps.some((op) => op.type === 'STOCK_REQUEST_CREATE'));

    // Owner approves the request
    await requestService.decideRequest({
      request: req,
      decision: 'APPROVED',
      reviewedBy: 'owner-1',
    });

    assert.equal(await requestService.getPendingCount(), 0);
    const stockAfter = await db.stock.getCurrentStockMilli(prodId);
    assert.equal(stockAfter, 35000); // 10 + 25 = 35 tins

    const opsAfter = await db.outbox.getPendingOps(10);
    assert.ok(opsAfter.some((op) => op.type === 'STOCK_REQUEST_DECIDE'));
  });

  it('should leave live stock unchanged when owner rejects a staff stock request', async () => {
    const prodId = await productService.createProduct({
      name: 'Basmati Rice 25kg Bag',
      unit: 'pc',
      price_paise: 185000,
      initial_stock_milli: 20000,
    });

    const req = await requestService.submitRequest({
      productId: prodId,
      requestedBy: 'emp-2',
      deltaMilli: -5000,
      reason: 'DAMAGE',
      note: 'Torn bags',
    });

    await requestService.decideRequest({
      request: req,
      decision: 'REJECTED',
      reviewedBy: 'owner-1',
      reviewNote: 'Bags were stitched, not damaged',
    });

    assert.equal(await requestService.getPendingCount(), 0);
    const stockAfter = await db.stock.getCurrentStockMilli(prodId);
    assert.equal(stockAfter, 20000);

    const all = await requestService.listRequests('REJECTED');
    assert.equal(all.length, 1);
    assert.equal(all[0]?.review_note, 'Bags were stitched, not damaged');
  });
});
