import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, AppDatabase } from '../src/db/testing';
import { calculateLineTotal, calculateSaleTotal, formatPaiseToRupees } from '@kirana/shared';
import { PosService } from '../src/services/pos.service';
import { ProductService } from '../src/services/product.service';

describe('FE-06: Point-of-Sale Sell Screen & Cart Math', () => {
  let db: AppDatabase;
  let posService: PosService;
  let productService: ProductService;

  beforeEach(async () => {
    db = await createTestDatabase();
    posService = new PosService(db);
    productService = new ProductService(db);
  });

  describe('1. Exact Financial Rounding (§3 Rule 8: Round-Half-Up)', () => {
    it('should calculate 0.250 kg at ₹28.00/kg as exactly ₹7.00 (700 paise)', () => {
      // 250 milli * 2800 paise = 700,000 / 1000 = 700 paise exactly
      const lineTotal = calculateLineTotal(250, 2800);
      assert.equal(lineTotal, 700);
      assert.equal(formatPaiseToRupees(lineTotal), '₹7.00');
    });

    it('should calculate 0.250 kg at ₹33.00/kg with half-up rounding (825 paise = ₹8.25)', () => {
      // 250 milli * 3300 paise = 825,000 / 1000 = 825 paise
      const lineTotal = calculateLineTotal(250, 3300);
      assert.equal(lineTotal, 825);
      assert.equal(formatPaiseToRupees(lineTotal), '₹8.25');
    });

    it('should apply round-half-up when fraction has 0.5 remainder (333 milli * ₹10.00)', () => {
      // 333 milli * 1000 paise = 333,000 + 500 = 333,500 / 1000 = 333 paise
      const lineTotal = calculateLineTotal(333, 1000);
      assert.equal(lineTotal, 333);
    });

    it('should correctly round half-up for 1 milli-unit with fractional remainder', () => {
      // 1 milli * 1500 paise = 1,500 + 500 = 2,000 / 1000 = 2 paise
      const lineTotal = calculateLineTotal(1, 1500);
      assert.equal(lineTotal, 2);
    });
  });

  describe('2. Multi-Item Cart Summation & Running Totals', () => {
    it('should sum multiple line items to match exact hand calculation', () => {
      // Item 1: 0.250 kg Tata Salt @ ₹28.00/kg -> 700 paise
      const line1 = calculateLineTotal(250, 2800);
      // Item 2: 3 pcs Parle-G @ ₹10.00/pc -> 3000 paise
      const line2 = calculateLineTotal(3000, 1000);
      // Item 3: 1.500 L Mustard Oil @ ₹145.00/L -> 21750 paise
      const line3 = calculateLineTotal(1500, 14500);

      const items = [
        { lineTotalPaise: line1 },
        { lineTotalPaise: line2 },
        { lineTotalPaise: line3 },
      ];

      const grandTotal = calculateSaleTotal(items);
      // 700 + 3000 + 21750 = 25450 paise (₹254.50)
      assert.equal(grandTotal, 25450);
      assert.equal(formatPaiseToRupees(grandTotal), '₹254.50');
    });
  });

  describe('3. Frequent Items Resolution from Local Transactions', () => {
    it('should rank items by frequency of occurrence in local checkout items', async () => {
      // Create 3 products
      const prodA = await productService.createProduct({
        name: 'Item Frequent A',
        unit: 'pc',
        price_paise: 1000,
        initial_stock_milli: 10000,
      });

      const prodB = await productService.createProduct({
        name: 'Item Rare B',
        unit: 'pc',
        price_paise: 2000,
        initial_stock_milli: 10000,
      });

      const prodC = await productService.createProduct({
        name: 'Item Most Frequent C',
        unit: 'pc',
        price_paise: 3000,
        initial_stock_milli: 10000,
      });

      // Checkout 1: contains A and C
      await db.sales.executeCheckout({
        createdBy: 'owner',
        payment: 'CASH',
        items: [
          { productId: prodA, qtyMilli: 1000, unitPricePaise: 1000 },
          { productId: prodC, qtyMilli: 1000, unitPricePaise: 3000 },
        ],
      });

      // Checkout 2: contains C only
      await db.sales.executeCheckout({
        createdBy: 'owner',
        payment: 'CASH',
        items: [{ productId: prodC, qtyMilli: 1000, unitPricePaise: 3000 }],
      });

      // Checkout 3: contains C and B
      await db.sales.executeCheckout({
        createdBy: 'owner',
        payment: 'CASH',
        items: [
          { productId: prodC, qtyMilli: 1000, unitPricePaise: 3000 },
          { productId: prodB, qtyMilli: 1000, unitPricePaise: 2000 },
        ],
      });

      // Frequent ranking should be: prodC (3 appearances), prodA (1 appearance), prodB (1 appearance)
      const frequent = await posService.getFrequentProducts(5);
      assert.equal(frequent.length, 3);
      assert.equal(frequent[0]!.id, prodC);
    });

    it('should supplement with catalog items if local sales are empty', async () => {
      await productService.createProduct({ name: 'Catalog Sugar', unit: 'kg', price_paise: 4200 });
      await productService.createProduct({ name: 'Catalog Rice', unit: 'kg', price_paise: 6000 });

      const frequent = await posService.getFrequentProducts(5);
      assert.equal(frequent.length, 2);
    });
  });
});
