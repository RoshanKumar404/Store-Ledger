import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatMoney,
  formatMoneyPlain,
  formatQty,
  escapeHtml,
  csvCell,
  renderBillHtml,
  can,
} from '@kirana/shared';
import { createTestDatabase, AppDatabase } from '../src/db/testing';
import { CustomerService } from '../src/services/customer.service';
import { ProductService } from '../src/services/product.service';

describe('FE-40 / SH-05 / FE-49: v3.1 Bills, Customer Codes, Formatting & Export', () => {
  let db: AppDatabase;
  let customerService: CustomerService;
  let productService: ProductService;

  beforeEach(async () => {
    db = await createTestDatabase();
    customerService = new CustomerService(db);
    productService = new ProductService(db);
  });

  it('SH-05: formatMoney and formatQty format integers without floats', () => {
    assert.equal(formatMoney(0), '₹0.00');
    assert.equal(formatMoney(1), '₹0.01');
    assert.equal(formatMoney(100_000_000), '₹1000000.00');
    assert.equal(formatMoney(-505), '-₹5.05');
    assert.equal(formatMoneyPlain(12345), '123.45');

    assert.equal(formatQty(250, 'kg'), '0.250 kg');
    assert.equal(formatQty(2000, 'pc'), '2 pc');
    assert.equal(formatQty(1500, 'l'), '1.500 l');
  });

  it('SH-05: escapeHtml and csvCell neutralize XSS and spreadsheet formula injection', () => {
    const xss = '<script>alert(1)</script>"><img src=x onerror=1>';
    const escaped = escapeHtml(xss);
    assert.ok(!escaped.includes('<script>'));
    assert.ok(!escaped.includes('<img'));

    assert.equal(csvCell('=1+1'), `"'=1+1"`);
    assert.equal(csvCell('+SUM(A1:A2)'), `"'${'+SUM(A1:A2)'}"`);
    assert.equal(csvCell('-100'), `"'-100"`);
    assert.equal(csvCell('@cmd'), `"'@cmd"`);
    assert.equal(csvCell('Ramesh "Bhai"'), `"Ramesh ""Bhai"""`);
  });

  it('FE-42: renderBillHtml produces safe HTML, supports CANCELLED watermark, and hides internal fields', () => {
    const html = renderBillHtml(
      {
        billNo: 'D1-000001',
        soldAt: Date.UTC(2026, 11, 2, 10, 0, 0),
        payment: 'CASH',
        totalPaise: 5000,
        customerName: '<script>alert(1)</script>',
        cancelled: true,
        items: [
          {
            name: 'Sugar',
            qtyMilli: 1000,
            unit: 'kg',
            unitPricePaise: 5000,
            lineTotalPaise: 5000,
          },
        ],
      },
      {
        name: 'Gupta Kirana',
        address: 'Main Market',
        phone: '9876543210',
        gstin: '27AAAAA0000A1Z5',
        bill_footer: 'Thank you!',
        bill_show_staff: false,
        bill_width: 'MM80',
      },
    );

    assert.ok(html.includes('D1-000001'));
    assert.ok(html.includes('CANCELLED'));
    assert.ok(!html.includes('<script>alert(1)</script>'));
    assert.ok(!html.toLowerCase().includes('profit'));
    assert.ok(!html.toLowerCase().includes('cost'));
  });

  it('FE-40 & FE-44: allocates unique offline bill_no & customer_no and detects duplicate phone', async () => {
    await db.syncState.setDeviceCode('D2');

    const custId = await customerService.createCustomer({
      name: 'Ramesh Kumar',
      phone: '9876543210',
    });
    const cust = await db.customers.findById(custId);
    assert.equal(cust?.customer_no, 'D2-C0001');

    const matches = await db.customers.findByPhoneMatch('9876543210');
    assert.equal(matches.length, 1);
    assert.equal(matches[0]!.id, custId);

    const prodId = await productService.createProduct({
      name: 'Rice',
      unit: 'kg',
      price_paise: 6000,
      initial_stock_milli: 10000,
    });

    const sale1 = await db.sales.executeCheckout({
      customerId: custId,
      payment: 'CASH',
      items: [{ productId: prodId, qtyMilli: 1000, unitPricePaise: 6000 }],
    });
    const sale2 = await db.sales.executeCheckout({
      customerId: null,
      payment: 'UPI',
      items: [{ productId: prodId, qtyMilli: 1000, unitPricePaise: 6000 }],
    });

    assert.equal(sale1.billNo, 'D2-000001');
    assert.equal(sale2.billNo, 'D2-000002');
  });

  it('FE-47: export permission is strictly OWNER-only', () => {
    assert.equal(can({ id: '1', shopId: 's1', role: 'OWNER' }, 'export'), true);
    assert.equal(can({ id: '2', shopId: 's1', role: 'SALESMAN' }, 'export'), false);
    assert.equal(can({ id: '3', shopId: 's1', role: 'STOREMAN' }, 'export'), false);
  });
});
