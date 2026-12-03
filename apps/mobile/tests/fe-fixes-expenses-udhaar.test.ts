import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, type AppDatabase } from '../src/db/testing';
import { ProductService } from '../src/services/product.service';
import { CustomerService } from '../src/services/customer.service';
import { TodayService } from '../src/services/today.service';

describe('Fixes: Expense Verification, Today Expenses & Udhaar in Total Sales', () => {
  let db: AppDatabase;
  let productService: ProductService;
  let customerService: CustomerService;

  beforeEach(async () => {
    db = await createTestDatabase();
    productService = new ProductService(db);
    customerService = new CustomerService(db);
  });

  it('queues EXPENSE_REVIEW on approve/reject, excludes rejected expenses, and includes expenses + direct Udhaar in TodayService', async () => {
    const prodId = await productService.createProduct({
      name: 'Sugar',
      unit: 'kg',
      price_paise: 4500,
      initial_stock_milli: 10000,
    });

    // Cash sale of ₹45.00
    await db.sales.executeCheckout({
      items: [
        {
          productId: prodId,
          qtyMilli: 1000,
          unitPricePaise: 4500,
        },
      ],
      payment: 'CASH',
    });

    // Direct Udhaar given of ₹200.00 on customer ledger (without sale row)
    const custId = await customerService.createCustomer({ name: 'Mohan', phone: '9876543210' });
    await db.ledger.recordEntry({
      customer_id: custId,
      created_by: 'owner-1',
      delta_paise: 20000,
      reason: 'CREDIT_SALE',
    });

    // Two expenses: ₹50 approved, ₹30 rejected
    const exp1 = await db.expenses.create({
      category: 'TEA_FOOD',
      title: 'Tea',
      amount_paise: 5000,
    });
    const exp2 = await db.expenses.create({
      category: 'OTHER',
      title: 'Wrong entry',
      amount_paise: 3000,
    });

    let pending = await db.expenses.getPendingReviews(30);
    assert.equal(pending.length, 2);

    await db.expenses.reviewExpense(exp1.id, 'APPROVED', 'owner-1');
    await db.expenses.reviewExpense(exp2.id, 'REJECTED', 'owner-1');

    pending = await db.expenses.getPendingReviews(30);
    assert.equal(pending.length, 0);

    const today = await new TodayService(db).getTodaySummary();
    // ₹45 cash sale + ₹200 direct Udhaar = ₹245 (24500 paise)
    assert.equal(today.salesTotalPaise, 24500);
    assert.equal(today.creditSalesPaise, 20000);
    // Only approved ₹50 expense remains active
    assert.equal(today.expensesTotalPaise, 5000);
  });
});
