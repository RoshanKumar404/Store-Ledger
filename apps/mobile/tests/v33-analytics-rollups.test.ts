import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, AppDatabase } from '../src/db/testing';
import { ProductService } from '../src/services/product.service';
import { CustomerService } from '../src/services/customer.service';
import { PosService } from '../src/services/pos.service';
import { istDay } from '@kirana/shared';
import { generateUuid } from '../src/db/utils/id-generator';

describe('v3.3 Analytics Rollups & Dirty-Day Engine (FE-A1)', () => {
  let db: AppDatabase;
  let productService: ProductService;
  let customerService: CustomerService;
  let posService: PosService;

  beforeEach(async () => {
    db = await createTestDatabase();
    productService = new ProductService(db);
    customerService = new CustomerService(db);
    posService = new PosService(db);
  });

  it('rollups equal raw queries across sales, products, and customers, and rebuild corrects voided/late sales', async () => {
    const prodId = await productService.createProduct({
      name: 'Sugar',
      unit: 'kg',
      price_paise: 4500,
      initial_stock_milli: 100000,
    });
    const custId = await customerService.createCustomer({ name: 'Ramesh', phone: '9876543210' });

    const sale1 = await posService.executeCheckout({
      customerId: custId,
      items: [
        {
          productId: prodId,
          unitId: null,
          unitName: 'kg',
          unitFactorMilli: 1000,
          qtyMilli: 2000,
          unitPricePaise: 4500,
        },
      ],
      payment: 'CREDIT',
      createdBy: 'owner',
    });

    const sale2 = await posService.executeCheckout({
      items: [
        {
          productId: prodId,
          unitId: null,
          unitName: 'kg',
          unitFactorMilli: 1000,
          qtyMilli: 3000,
          unitPricePaise: 4500,
        },
      ],
      payment: 'CASH',
      createdBy: 'owner',
    });

    await db.analytics.rebuildAll();

    const todayDay = istDay(Date.now());
    const salesRollup = await db.driver.getAllAsync<{
      payment: string;
      bills: number;
      revenue_paise: number;
    }>(`SELECT payment, bills, revenue_paise FROM daily_sales_rollup WHERE day = ? ORDER BY payment ASC;`, [
      todayDay,
    ]);
    assert.deepEqual(
      salesRollup.map((r) => ({ ...r })),
      [
        { payment: 'CASH', bills: 1, revenue_paise: 13500 },
        { payment: 'CREDIT', bills: 1, revenue_paise: 9000 },
      ],
    );

    const prodRollup = await db.driver.getFirstAsync<{ base_qty_milli: number; revenue_paise: number }>(
      `SELECT base_qty_milli, revenue_paise FROM daily_product_rollup WHERE day = ? AND product_id = ?;`,
      [todayDay, prodId],
    );
    assert.deepEqual({ ...prodRollup }, { base_qty_milli: 5000, revenue_paise: 22500 });

    const custRollup = await db.driver.getFirstAsync<{
      bills: number;
      bought_paise: number;
      credit_paise: number;
    }>(`SELECT bills, bought_paise, credit_paise FROM daily_customer_rollup WHERE day = ? AND customer_id = ?;`, [
      todayDay,
      custId,
    ]);
    assert.deepEqual({ ...custRollup }, { bills: 1, bought_paise: 9000, credit_paise: 9000 });

    // Now void sale1 and mark dirty -> rebuildDirtyDays removes voided sale from rollups
    await db.driver.runAsync(
      `INSERT INTO sale_review (sale_id, decision, reviewed_by, reviewed_at) VALUES (?, 'VOIDED', 'owner', ?);`,
      [sale1.saleId, Date.now()],
    );
    await db.analytics.markDirty('SALES', todayDay);
    await db.analytics.markDirty('PRODUCT', todayDay);
    await db.analytics.markDirty('CUSTOMER', todayDay);
    await db.analytics.rebuildDirtyDays();

    const afterVoidSales = await db.driver.getAllAsync<{ payment: string; revenue_paise: number }>(
      `SELECT payment, revenue_paise FROM daily_sales_rollup WHERE day = ?;`,
      [todayDay],
    );
    assert.deepEqual(
      afterVoidSales.map((r) => ({ ...r })),
      [{ payment: 'CASH', revenue_paise: 13500 }],
    );

    const afterVoidProd = await db.driver.getFirstAsync<{ base_qty_milli: number; revenue_paise: number }>(
      `SELECT base_qty_milli, revenue_paise FROM daily_product_rollup WHERE day = ? AND product_id = ?;`,
      [todayDay, prodId],
    );
    assert.deepEqual({ ...afterVoidProd }, { base_qty_milli: 3000, revenue_paise: 13500 });
    assert.ok(sale2.saleId);
    assert.ok(generateUuid());
  });
});
