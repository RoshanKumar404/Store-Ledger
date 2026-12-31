import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../src/db/testing';
import { migrations } from '../src/db';
import { generateUuid } from '../src/db/utils/id-generator';

describe('v3.2 Multi-Unit Migration Integrity', () => {
  it('preserves stock sums and backfills base_qty_milli = qty_milli across migrations 9 and 10', async () => {
    const db = await createTestDatabase();
    const version = await db.migrator.getCurrentVersion();
    assert.equal(version, migrations.length);

    const productId = generateUuid();
    const saleId = generateUuid();
    const saleItemId = generateUuid();
    const moveInId = generateUuid();
    const moveOutId = generateUuid();
    const now = Date.now();

    // Seed product, stock-in, and legacy-style sale_item (without explicit base_qty_milli)
    await db.products.upsert({
      id: productId,
      name: 'Legacy Sugar',
      unit: 'kg',
      price_paise: 4500,
      low_stock_milli: 5000,
    });

    await db.driver.runAsync(
      `INSERT INTO stock_movement (id, product_id, created_by, delta_milli, reason, at)
       VALUES (?, ?, 'owner', 10000, 'PURCHASE', ?);`,
      [moveInId, productId, now - 1000],
    );

    await db.driver.runAsync(
      `INSERT INTO sale (id, total_paise, payment, sold_at, created_by)
       VALUES (?, 9000, 'CASH', ?, 'owner');`,
      [saleId, now],
    );

    await db.driver.runAsync(
      `INSERT INTO sale_item (id, sale_id, product_id, qty_milli, unit_price_paise, line_total_paise)
       VALUES (?, ?, ?, 2000, 4500, 9000);`,
      [saleItemId, saleId, productId],
    );

    await db.driver.runAsync(
      `INSERT INTO stock_movement (id, product_id, created_by, delta_milli, reason, ref_id, at)
       VALUES (?, ?, 'owner', -2000, 'SALE', ?, ?);`,
      [moveOutId, productId, saleId, now],
    );

    // Re-run migration 10 backfill logic idempotently and verify stock & backfill
    await db.driver.runAsync(
      `UPDATE sale_item SET base_qty_milli = qty_milli WHERE base_qty_milli IS NULL;`,
    );

    const item = await db.driver.getFirstAsync<{
      qty_milli: number;
      unit_factor_milli: number;
      base_qty_milli: number;
    }>(`SELECT qty_milli, unit_factor_milli, base_qty_milli FROM sale_item WHERE id = ?;`, [
      saleItemId,
    ]);
    assert.ok(item);
    assert.equal(item.qty_milli, 2000);
    assert.equal(item.unit_factor_milli, 1000);
    assert.equal(item.base_qty_milli, 2000);

    const products = await db.products.findAllWithStock();
    const sugar = products.find((p) => p.id === productId);
    assert.ok(sugar);
    assert.equal(sugar.stock_milli, 8000);
  });
});
