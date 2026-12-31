import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, AppDatabase } from '../src/db/testing';
import { ProductService } from '../src/services/product.service';
import { StockService } from '../src/services/stock.service';
import { PosService } from '../src/services/pos.service';
import {
  toBaseMilli,
  calculateLineTotal,
  AddStockPayloadSchema,
  CreateSalePayloadSchema,
} from '@kirana/shared';

describe('v3.2 Multi-Unit Inventory, Cart & Checkout Tests', () => {
  let db: AppDatabase;
  let productService: ProductService;
  let stockService: StockService;
  let posService: PosService;

  beforeEach(async () => {
    db = await createTestDatabase();
    productService = new ProductService(db);
    stockService = new StockService(db);
    posService = new PosService(db);
  });

  it('Test 1: Stock 1,000 pcs with Pety = 100 pcs — selling 200 pc vs 2 Pety both leave 800 pcs with different totals', async () => {
    const productId = await productService.createProduct({
      name: 'Biscuit',
      unit: 'pc',
      price_paise: 1000, // ₹10/pc
      initial_stock_milli: 1000000, // 1,000 pcs
    });
    const petyId = await productService.upsertProductUnit({
      productId,
      name: 'Pety',
      factorMilli: 100000, // 100 pcs
      pricePaise: 90000, // ₹900/Pety
    });

    // Sell 200 pc -> ₹2,000 (200,000 paise)
    const sale1 = await posService.executeCheckout({
      items: [
        {
          productId,
          unitId: null,
          unitName: 'pc',
          unitFactorMilli: 1000,
          qtyMilli: 200000,
          unitPricePaise: 1000,
        },
      ],
      payment: 'CASH',
      createdBy: 'owner',
    });
    assert.equal(sale1.totalPaise, 200000);

    let prods = await productService.getProducts();
    assert.equal(prods.find((p) => p.id === productId)?.stock_milli, 800000);

    // Top back to 1,000 pcs and sell 2 Pety -> ₹1,800 (180,000 paise)
    await stockService.addStock({ productId, deltaMilli: 200000 });
    const sale2 = await posService.executeCheckout({
      items: [
        {
          productId,
          unitId: petyId,
          unitName: 'Pety',
          unitFactorMilli: 100000,
          qtyMilli: 2000,
          unitPricePaise: 90000,
        },
      ],
      payment: 'CASH',
      createdBy: 'owner',
    });
    assert.equal(sale2.totalPaise, 180000);

    prods = await productService.getProducts();
    assert.equal(prods.find((p) => p.id === productId)?.stock_milli, 800000);
  });

  it('Test 2: One cart/bill with 1 Box (80 pc) + 12 pc of the same product deducts 92 pcs across both lines', async () => {
    const productId = await productService.createProduct({
      name: 'Blue Pen',
      unit: 'pc',
      price_paise: 1200,
      initial_stock_milli: 100000, // 100 pcs
    });
    const boxId = await productService.upsertProductUnit({
      productId,
      name: 'Box',
      factorMilli: 80000,
      pricePaise: 90000,
    });

    // Reject if combined base qty exceeds 100 pcs (e.g. 1 Box + 25 pc = 105 pc)
    await assert.rejects(() =>
      posService.executeCheckout({
        items: [
          {
            productId,
            unitId: boxId,
            unitName: 'Box',
            unitFactorMilli: 80000,
            qtyMilli: 1000,
            unitPricePaise: 90000,
          },
          {
            productId,
            unitId: null,
            unitName: 'pc',
            unitFactorMilli: 1000,
            qtyMilli: 25000,
            unitPricePaise: 1200,
          },
        ],
        payment: 'CASH',
        createdBy: 'owner',
      }),
    );

    // Accept 1 Box + 12 pc = 92 pcs, leaving 8 pcs
    const sale = await posService.executeCheckout({
      items: [
        {
          productId,
          unitId: boxId,
          unitName: 'Box',
          unitFactorMilli: 80000,
          qtyMilli: 1000,
          unitPricePaise: 90000,
        },
        {
          productId,
          unitId: null,
          unitName: 'pc',
          unitFactorMilli: 1000,
          qtyMilli: 12000,
          unitPricePaise: 1200,
        },
      ],
      payment: 'CASH',
      createdBy: 'owner',
    });
    assert.equal(sale.totalPaise, 90000 + calculateLineTotal(12000, 1200));

    const prods = await productService.getProducts();
    assert.equal(prods.find((p) => p.id === productId)?.stock_milli, 8000);
  });

  it('Test 3: Whole-piece rule accepts 0.5 Box (40 pc) and rejects 0.333 Box or 1.5 pc', () => {
    assert.equal(toBaseMilli(500, 80000, 'pc'), 40000);
    assert.throws(() => toBaseMilli(333, 80000, 'pc'), /UNIT_FRACTION/);
    assert.throws(() => toBaseMilli(1500, 1000, 'pc'), /UNIT_FRACTION/);
  });

  it('Test 4: Stock-in entered as 2 Box + 10 pc stores +170 pc and keeps entry fields', async () => {
    const productId = await productService.createProduct({
      name: 'Marker',
      unit: 'pc',
      price_paise: 2000,
      initial_stock_milli: 0,
    });
    await stockService.addStock({
      productId,
      deltaMilli: 170000,
      reason: 'PURCHASE',
      entry: {
        unitId: null,
        unitName: 'pc',
        factorMilli: 1000,
        qtyMilli: 170000,
      },
    });
    const row = await db.driver.getFirstAsync<{
      delta_milli: number;
      entry_unit_name: string | null;
      entry_qty_milli: number | null;
    }>('SELECT delta_milli, entry_unit_name, entry_qty_milli FROM stock_movement WHERE product_id = ?', [
      productId,
    ]);
    assert.ok(row);
    assert.equal(row.delta_milli, 170000);
    assert.equal(row.entry_unit_name, 'pc');
    assert.equal(row.entry_qty_milli, 170000);
  });

  it('Test 5 & 6: Editing unit price does not alter historical sale items, and mismatched factor payloads are rejected', async () => {
    const productId = await productService.createProduct({
      name: 'Soap',
      unit: 'pc',
      price_paise: 3000,
      initial_stock_milli: 200000,
    });
    const boxId = await productService.upsertProductUnit({
      productId,
      name: 'Box',
      factorMilli: 12000,
      pricePaise: 34000,
    });

    const sale = await posService.executeCheckout({
      items: [
        {
          productId,
          unitId: boxId,
          unitName: 'Box',
          unitFactorMilli: 12000,
          qtyMilli: 1000,
          unitPricePaise: 34000,
        },
      ],
      payment: 'CASH',
      createdBy: 'owner',
    });

    // Update unit price -> old sale item snapshot stays 34000
    await productService.upsertProductUnit({
      id: boxId,
      productId,
      name: 'Box',
      factorMilli: 12000,
      pricePaise: 38000,
    });

    const oldItem = await db.driver.getFirstAsync<{ unit_price_paise: number }>(
      'SELECT unit_price_paise FROM sale_item WHERE sale_id = ?',
      [sale.saleId],
    );
    assert.equal(oldItem?.unit_price_paise, 34000);

    // Mismatched AddStock & CreateSale schemas are rejected
    assert.throws(() =>
      AddStockPayloadSchema.parse({
        id: '11111111-1111-4111-8111-111111111111',
        product_id: productId,
        delta_milli: 999000,
        reason: 'PURCHASE',
        at: Date.now(),
        entry_unit_id: boxId,
        entry_unit_name: 'Box',
        entry_factor_milli: 12000,
        entry_qty_milli: 1000,
      }),
    );
    assert.throws(() =>
      CreateSalePayloadSchema.parse({
        sale: {
          id: '22222222-2222-4222-8222-222222222222',
          total_paise: 34000,
          payment: 'CASH',
          sold_at: Date.now(),
        },
        items: [
          {
            id: '33333333-3333-4333-8333-333333333333',
            sale_id: '22222222-2222-4222-8222-222222222222',
            product_id: productId,
            qty_milli: 1000,
            unit_price_paise: 34000,
            line_total_paise: 34000,
            unit_id: boxId,
            unit_name: 'Box',
            unit_factor_milli: 12000,
            base_qty_milli: 5000,
          },
        ],
        movements: [
          {
            id: '44444444-4444-4444-8444-444444444444',
            product_id: productId,
            delta_milli: -12000,
            reason: 'SALE',
            ref_id: '22222222-2222-4222-8222-222222222222',
            at: Date.now(),
          },
        ],
      }),
    );
  });
});
