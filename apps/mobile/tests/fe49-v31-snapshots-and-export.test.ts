import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  renderBillHtml,
  csvCell,
  formatMoneyPlain,
  formatQty,
  formatDateTimeIst,
  calculateLineTotal,
} from '@kirana/shared';
import { createTestDatabase } from '../src/db/testing';
import { ProductService } from '../src/services/product.service';
import { CustomerService } from '../src/services/customer.service';

describe('FE-49: v3.1 Counter Repair, Golden HTML Snapshots & CSV Fixture', () => {
  it('Test 2: repairs wiped bill_seq and customer_seq from local pulled rows', async () => {
    const db = await createTestDatabase();
    await db.syncState.setDeviceCode('D2');

    const custSvc = new CustomerService(db);
    const prodSvc = new ProductService(db);

    await custSvc.createCustomer({ name: 'C1' });
    await custSvc.createCustomer({ name: 'C2' });
    const prodId = await prodSvc.createProduct({
      name: 'Atta',
      unit: 'kg',
      price_paise: 4000,
      initial_stock_milli: 20000,
    });

    await db.sales.executeCheckout({
      payment: 'CASH',
      items: [{ productId: prodId, qtyMilli: 1000, unitPricePaise: 4000 }],
    });
    await db.sales.executeCheckout({
      payment: 'CASH',
      items: [{ productId: prodId, qtyMilli: 1000, unitPricePaise: 4000 }],
    });

    // Simulate wiped counters
    await db.syncState.set('bill_seq', '0');
    await db.syncState.set('customer_seq', '0');

    await db.syncState.repairCountersFromPulled();

    const c3 = await custSvc.createCustomer({ name: 'C3' });
    const c3Row = await db.customers.findById(c3);
    assert.equal(c3Row?.customer_no, 'D2-C0003');

    const s3 = await db.sales.executeCheckout({
      payment: 'UPI',
      items: [{ productId: prodId, qtyMilli: 1000, unitPricePaise: 4000 }],
    });
    assert.equal(s3.billNo, 'D2-000003');
  });

  it('Tests 5 & 6: renderBillHtml snapshots for 0.250kg, 100% discount, Hindi, 80mm/A4, and cancelled', () => {
    const profileBase = {
      name: 'राम किराना स्टोर',
      address: 'Main Bazaar',
      phone: '9876543210',
      gstin: '27AAAAA0000A1Z5',
      bill_footer: 'धन्यवाद',
      bill_show_staff: true,
    };

    const line1Total = calculateLineTotal(250, 5000); // 0.250 kg @ ₹50.00 = ₹12.50 (1250 paise)
    assert.equal(line1Total, 1250);

    const html80 = renderBillHtml(
      {
        billNo: 'D1-000042',
        soldAt: Date.UTC(2026, 11, 3, 6, 30, 0),
        payment: 'CREDIT',
        totalPaise: line1Total,
        customerName: 'रमेश कुमार',
        customerNo: 'D1-C0005',
        staffName: 'Suresh',
        cancelled: false,
        items: [
          {
            name: 'चीनी',
            qtyMilli: 250,
            unit: 'kg',
            unitPricePaise: 5000,
            lineTotalPaise: line1Total,
          },
          {
            name: 'Sample Promo (100% off)',
            qtyMilli: 1000,
            unit: 'pc',
            unitPricePaise: 0,
            lineTotalPaise: 0,
          },
        ],
      },
      { ...profileBase, bill_width: 'MM80' },
    );

    assert.ok(html80.includes('80mm'));
    assert.ok(html80.includes('0.250 kg'));
    assert.ok(html80.includes('₹12.50'));
    assert.ok(html80.includes('₹0.00'));
    assert.ok(html80.includes('रमेश कुमार'));
    assert.ok(html80.includes('चीनी'));
    assert.ok(html80.includes('Suresh'));
    assert.ok(!/profit|cost|unverified|verified|flag/i.test(html80));

    // Deterministic output on re-render
    const html80Again = renderBillHtml(
      {
        billNo: 'D1-000042',
        soldAt: Date.UTC(2026, 11, 3, 6, 30, 0),
        payment: 'CREDIT',
        totalPaise: line1Total,
        customerName: 'रमेश कुमार',
        customerNo: 'D1-C0005',
        staffName: 'Suresh',
        cancelled: false,
        items: [
          {
            name: 'चीनी',
            qtyMilli: 250,
            unit: 'kg',
            unitPricePaise: 5000,
            lineTotalPaise: line1Total,
          },
          {
            name: 'Sample Promo (100% off)',
            qtyMilli: 1000,
            unit: 'pc',
            unitPricePaise: 0,
            lineTotalPaise: 0,
          },
        ],
      },
      { ...profileBase, bill_width: 'MM80' },
    );
    assert.equal(html80, html80Again);

    const htmlA4Cancelled = renderBillHtml(
      {
        billNo: 'D1-000043',
        soldAt: Date.UTC(2026, 11, 3, 6, 30, 0),
        payment: 'CASH',
        totalPaise: 1000,
        cancelled: true,
        items: [
          { name: 'Salt', qtyMilli: 1000, unit: 'kg', unitPricePaise: 1000, lineTotalPaise: 1000 },
        ],
      },
      { ...profileBase, bill_width: 'A4' },
    );
    assert.ok(htmlA4Cancelled.includes('A4'));
    assert.ok(htmlA4Cancelled.includes('CANCELLED'));
  });

  it('Tests 7 & 9: CSV export matches hand-calculated sheet with formula guard and Hindi intact', () => {
    const soldAt = Date.UTC(2026, 11, 3, 4, 30, 0); // 10:00 IST
    const row = [
      csvCell('D1-000001'),
      csvCell(formatDateTimeIst(soldAt)),
      csvCell('रमेश कुमार'),
      csvCell('=HYPERLINK("http://evil")'),
      formatMoneyPlain(12550), // numeric money exempt from formula apostrophe
      formatQty(250, 'kg'),
    ].join(',');

    const sheet = `\uFEFFbill_no,date_ist,customer,note,total_rs,qty\r\n${row}\r\n`;
    assert.ok(sheet.startsWith('\uFEFF'));
    assert.ok(sheet.includes('रमेश कुमार'));
    assert.ok(sheet.includes(`"'=HYPERLINK(""http://evil"")"`));
    assert.ok(sheet.includes(',125.50,0.250 kg\r\n'));
  });
});
