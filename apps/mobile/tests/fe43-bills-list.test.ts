import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, type AppDatabase } from '../src/db/testing';
import { ProductService } from '../src/services/product.service';
import { CustomerService } from '../src/services/customer.service';

describe('FE-43: Keyset-Paged Bills List, Escaped LIKE Search & Filters', () => {
  let db: AppDatabase;
  let productService: ProductService;
  let customerService: CustomerService;

  beforeEach(async () => {
    db = await createTestDatabase();
    productService = new ProductService(db);
    customerService = new CustomerService(db);
  });

  it('pages cleanly across bills sharing identical sold_at timestamps without duplicates or gaps', async () => {
    const prodId = await productService.createProduct({
      name: 'Tea',
      unit: 'pc',
      price_paise: 1000,
      initial_stock_milli: 20000,
    });

    const sameTime = Date.UTC(2026, 11, 3, 8, 0, 0);
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await db.sales.executeCheckout({
        payment: 'CASH',
        soldAt: sameTime,
        createdBy: 'u1',
        items: [{ productId: prodId, qtyMilli: 1000, unitPricePaise: 1000 }],
      });
      ids.push(res.saleId);
    }

    const page1 = await db.sales.queryBillsPage({ limit: 2 });
    assert.equal(page1.length, 2);

    const last1 = page1[page1.length - 1]!;
    const page2 = await db.sales.queryBillsPage({
      cursor: { soldAt: last1.sold_at, id: last1.id },
      limit: 2,
    });
    assert.equal(page2.length, 2);

    const last2 = page2[page2.length - 1]!;
    const page3 = await db.sales.queryBillsPage({
      cursor: { soldAt: last2.sold_at, id: last2.id },
      limit: 2,
    });
    assert.equal(page3.length, 1);

    const seen = [...page1, ...page2, ...page3].map((r) => r.id);
    assert.equal(new Set(seen).size, 5);
    assert.deepEqual(new Set(seen), new Set(ids));
  });

  it('escapes % in search so searching 100% does not act as a wildcard', async () => {
    const prodId = await productService.createProduct({
      name: 'Sugar',
      unit: 'kg',
      price_paise: 4000,
      initial_stock_milli: 10000,
    });
    const custLiteral = await customerService.createCustomer({ name: '100% Fresh Mart' });
    const custOther = await customerService.createCustomer({ name: '1000 Mart' });

    await db.sales.executeCheckout({
      customerId: custLiteral,
      payment: 'CASH',
      createdBy: 'u1',
      items: [{ productId: prodId, qtyMilli: 1000, unitPricePaise: 4000 }],
    });
    await db.sales.executeCheckout({
      customerId: custOther,
      payment: 'UPI',
      createdBy: 'u2',
      items: [{ productId: prodId, qtyMilli: 1000, unitPricePaise: 4000 }],
    });

    const matches = await db.sales.queryBillsPage({ search: '100%' });
    assert.equal(matches.length, 1);
    assert.equal(matches[0]!.customer_name, '100% Fresh Mart');

    const u2Only = await db.sales.queryBillsPage({ createdBy: 'u2', payment: 'UPI' });
    assert.equal(u2Only.length, 1);
    assert.equal(u2Only[0]!.customer_name, '1000 Mart');
  });
});
