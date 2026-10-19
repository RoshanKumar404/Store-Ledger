import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { getDbPool, closeDbPool, DatabaseMigrator } from '../src/db/index.js';

describe('BE-02: PostgreSQL Migrations & Composite Schema Invariants', () => {
  const pool = getDbPool();
  const migrator = new DatabaseMigrator(pool);

  after(async () => {
    await closeDbPool();
  });

  test('should discover and parse migration files in ascending order', () => {
    const files = migrator.loadMigrationFiles();
    assert.ok(files.length >= 1, 'Expected at least 1 migration file');
    assert.equal(files[0].version, 1);
    assert.equal(files[0].name, 'initial_schema');
    assert.ok(files[0].sql.includes('CREATE TABLE IF NOT EXISTS shop'));
    assert.ok(files[0].sql.includes('CREATE TABLE IF NOT EXISTS app_user'));
    assert.ok(files[0].sql.includes('CREATE TABLE IF NOT EXISTS product'));
  });

  test('should be idempotent when runPendingMigrations is executed multiple times', async () => {
    const res1 = await migrator.runPendingMigrations();
    assert.ok(res1.currentVersion >= 1);

    const res2 = await migrator.runPendingMigrations();
    assert.equal(
      res2.applied.length,
      0,
      'Second run should not apply any already-applied migrations',
    );
    assert.equal(res2.currentVersion, res1.currentVersion);
  });

  test('should verify all 12 core tables exist in the PostgreSQL database', async () => {
    const expectedTables = [
      'schema_migrations',
      'shop',
      'app_user',
      'refresh_token',
      'product',
      'customer',
      'sale',
      'sale_item',
      'stock_movement',
      'ledger_entry',
      'movement_review',
      'change_log',
      'processed_op',
    ];

    const client = await pool.connect();
    try {
      const res = await client.query<{ table_name: string }>(`
        SELECT table_name 
        FROM information_schema.tables 
        WHERE table_schema = 'public'
      `);
      const existingTables = new Set(res.rows.map((r) => r.table_name));

      for (const table of expectedTables) {
        assert.ok(existingTables.has(table), `Expected table "${table}" to exist in PostgreSQL`);
      }
    } finally {
      client.release();
    }
  });

  test("should prove tenant isolation invariant: inserting a sale that references another shop's product fails", async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Create Shop A and Shop B
      const shopA = crypto.randomUUID();
      const shopB = crypto.randomUUID();
      await client.query('INSERT INTO shop (id, name, last_seq) VALUES ($1, $2, 0)', [
        shopA,
        'Shop Alpha',
      ]);
      await client.query('INSERT INTO shop (id, name, last_seq) VALUES ($1, $2, 0)', [
        shopB,
        'Shop Beta',
      ]);

      // Create User in Shop A
      const userA = crypto.randomUUID();
      await client.query(
        'INSERT INTO app_user (id, shop_id, email, password_hash, role) VALUES ($1, $2, $3, $4, $5)',
        [userA, shopA, `owner_${shopA.slice(0, 8)}@alpha.com`, 'hash', 'OWNER'],
      );

      // Create Product in Shop B (NOT Shop A)
      const prodB = crypto.randomUUID();
      await client.query(
        `INSERT INTO product (id, shop_id, name, unit, price_paise, low_stock_milli)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [prodB, shopB, 'Parle-G 100g', 'pc', 1000, 10000],
      );

      // Create Sale in Shop A
      const saleA = crypto.randomUUID();
      await client.query(
        `INSERT INTO sale (id, shop_id, created_by, total_paise, payment, sold_at)
         VALUES ($1, $2, $3, $4, $5, now())`,
        [saleA, shopA, userA, 1000, 'CASH'],
      );

      // Attempt to insert sale_item in Shop A referencing Product B (from Shop B)
      // Must FAIL because of composite foreign key: FOREIGN KEY (shop_id, product_id) REFERENCES product (shop_id, id)
      const saleItemId = crypto.randomUUID();
      await assert.rejects(
        async () => {
          await client.query(
            `INSERT INTO sale_item (id, shop_id, sale_id, product_id, qty_milli, unit_price_paise, line_total_paise)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [saleItemId, shopA, saleA, prodB, 1000, 1000, 1000],
          );
        },
        (err: any) => {
          // PostgreSQL foreign key violation error code 23503
          assert.equal(err.code, '23503');
          return true;
        },
        'Expected cross-shop product reference to violate composite foreign key constraint',
      );

      await client.query('ROLLBACK');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });
});
