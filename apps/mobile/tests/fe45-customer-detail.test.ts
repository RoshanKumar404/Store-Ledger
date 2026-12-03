import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, type AppDatabase } from '../src/db/testing';
import { ProductService } from '../src/services/product.service';
import { CustomerService } from '../src/services/customer.service';

describe('FE-45: Customer Detail & Purchase History', () => {
  let db: AppDatabase;
  let productService: ProductService;
  let customerService: CustomerService;

  beforeEach(async () => {
    db = await createTestDatabase();
    productService = new ProductService(db);
    customerService = new CustomerService(db);
  });

  it('excludes VOIDED bills from owner summary & top products and uses integer half-up average', async () => {
    const custId = await customerService.createCustomer({ name: 'Anil', phone: '9999999999' });
    const riceId = await productService.createProduct({
      name: 'Rice',
      unit: 'kg',
      price_paise: 100,
      initial_stock_milli: 50000,
    });
    const sugarId = await productService.createProduct({
      name: 'Sugar',
      unit: 'kg',
      price_paise: 201,
      initial_stock_milli: 50000,
    });

    // Bill 1: 100 paise
    await db.sales.executeCheckout({
      customerId: custId,
      createdBy: 'owner',
      payment: 'CASH',
      soldAt: 1000,
      items: [{ productId: riceId, qtyMilli: 1000, unitPricePaise: 100 }],
    });

    // Bill 2: 201 paise -> total 301 across 2 bills -> half-up avg = 151 paise
    await db.sales.executeCheckout({
      customerId: custId,
      createdBy: 'salesman-1',
      payment: 'UPI',
      soldAt: 2000,
      items: [{ productId: sugarId, qtyMilli: 1000, unitPricePaise: 201 }],
    });

    // Bill 3: VOIDED -> must be excluded from summary and top products
    const voided = await db.sales.executeCheckout({
      customerId: custId,
      createdBy: 'salesman-1',
      payment: 'CASH',
      soldAt: 3000,
      items: [{ productId: riceId, qtyMilli: 10000, unitPricePaise: 100 }],
    });
    await db.sales.voidSale(voided.saleId, 'owner', 'Mistake');

    const summary = await db.sales.getCustomerPurchaseSummary(custId);
    assert.equal(summary.bills, 2);
    assert.equal(summary.total_paise, 301);
    assert.equal(summary.avg_bill_paise, 151);
    assert.equal(summary.last_at, 2000);

    const top = await db.sales.getCustomerTopProducts(custId, 10);
    assert.equal(top.length, 2);
    assert.equal(top[0]!.qty_milli, 1000);

    // Salesman-scoped bills only include salesman-1's bills
    const salesmanBills = await db.sales.queryBillsPage({
      customerId: custId,
      createdBy: 'salesman-1',
    });
    assert.equal(salesmanBills.length, 2);
  });
});
