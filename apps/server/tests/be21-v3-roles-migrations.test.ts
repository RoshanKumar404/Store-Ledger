import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { getDbPool, closeDbPool } from '../src/db/index.js';

describe('BE-21 & BE-22: v3 Roles & Finance Migration Invariants', () => {
  const pool = getDbPool();

  after(async () => {
    await closeDbPool();
  });

  test('should verify all v3 tables exist in PostgreSQL', async () => {
    const expectedTables = [
      'staff_invite',
      'product_cost',
      'sale_item_cost',
      'sale_flag',
      'audit_log',
      'sale_review',
      'supplier',
      'purchase',
      'purchase_item',
      'supplier_payment',
      'expense',
      'expense_review',
      'cash_close',
      'stock_level',
      'customer_balance',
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
        assert.ok(existingTables.has(table), `Expected v3 table "${table}" to exist in PostgreSQL`);
      }
    } finally {
      client.release();
    }
  });

  test('should reject OWNER without email and staff without username (§BE-21)', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const shopId = crypto.randomUUID();
      await client.query('INSERT INTO shop (id, name, last_seq) VALUES ($1, $2, 0)', [
        shopId,
        'Test Wholesaler Shop',
      ]);

      // 1. Owner without email must fail
      const ownerId = crypto.randomUUID();
      await client.query('SAVEPOINT sp1');
      await assert.rejects(
        async () => {
          await client.query(
            'INSERT INTO app_user (id, shop_id, email, password_hash, role) VALUES ($1, $2, NULL, $3, $4)',
            [ownerId, shopId, 'hash', 'OWNER'],
          );
        },
        (err: any) => {
          assert.equal(err.code, '23514', 'Expected check_violation for OWNER without email');
          return true;
        },
      );
      await client.query('ROLLBACK TO SAVEPOINT sp1');

      // 2. Staff (SALESMAN) without username must fail
      const staffId = crypto.randomUUID();
      await client.query('SAVEPOINT sp2');
      await assert.rejects(
        async () => {
          await client.query(
            'INSERT INTO app_user (id, shop_id, username, password_hash, role) VALUES ($1, $2, NULL, $3, $4)',
            [staffId, shopId, 'hash', 'SALESMAN'],
          );
        },
        (err: any) => {
          assert.equal(err.code, '23514', 'Expected check_violation for SALESMAN without username');
          return true;
        },
      );
      await client.query('ROLLBACK TO SAVEPOINT sp2');

      // 3. Valid OWNER and valid SALESMAN succeed
      const validOwnerId = crypto.randomUUID();
      await client.query(
        'INSERT INTO app_user (id, shop_id, email, password_hash, role) VALUES ($1, $2, $3, $4, $5)',
        [validOwnerId, shopId, `owner_${shopId.slice(0, 8)}@test.com`, 'hash', 'OWNER'],
      );

      const validSalesmanId = crypto.randomUUID();
      await client.query(
        'INSERT INTO app_user (id, shop_id, username, password_hash, role) VALUES ($1, $2, $3, $4, $5)',
        [validSalesmanId, shopId, `salesman_${shopId.slice(0, 8)}`, 'pin_hash', 'SALESMAN'],
      );

      await client.query('ROLLBACK');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  test('should enforce cross-shop foreign key isolation on v3 tables (§BE-22)', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const shopA = crypto.randomUUID();
      const shopB = crypto.randomUUID();
      await client.query('INSERT INTO shop (id, name, last_seq) VALUES ($1, $2, 0)', [shopA, 'Shop A']);
      await client.query('INSERT INTO shop (id, name, last_seq) VALUES ($1, $2, 0)', [shopB, 'Shop B']);

      const ownerA = crypto.randomUUID();
      await client.query(
        'INSERT INTO app_user (id, shop_id, email, password_hash, role) VALUES ($1, $2, $3, $4, $5)',
        [ownerA, shopA, `owner_${shopA.slice(0, 8)}@a.com`, 'hash', 'OWNER'],
      );

      const ownerB = crypto.randomUUID();
      await client.query(
        'INSERT INTO app_user (id, shop_id, email, password_hash, role) VALUES ($1, $2, $3, $4, $5)',
        [ownerB, shopB, `owner_${shopB.slice(0, 8)}@b.com`, 'hash', 'OWNER'],
      );

      // Create Product in Shop B
      const prodB = crypto.randomUUID();
      await client.query(
        'INSERT INTO product (id, shop_id, name, unit, price_paise) VALUES ($1, $2, $3, $4, $5)',
        [prodB, shopB, 'Sugar 1kg', 'kg', 4500],
      );

      // Attempt to insert product_cost in Shop A referencing product from Shop B
      await assert.rejects(
        async () => {
          await client.query(
            'INSERT INTO product_cost (shop_id, product_id, avg_cost_paise) VALUES ($1, $2, $3)',
            [shopA, prodB, 4000],
          );
        },
        (err: any) => {
          assert.equal(err.code, '23503', 'Expected foreign key violation for cross-shop product_cost');
          return true;
        },
      );

      await client.query('ROLLBACK');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  test('should cascade delete all v3 data when shop is deleted (§BE-22)', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const shopId = crypto.randomUUID();
      await client.query('INSERT INTO shop (id, name, last_seq) VALUES ($1, $2, 0)', [shopId, 'Shop To Delete']);

      const ownerId = crypto.randomUUID();
      await client.query(
        'INSERT INTO app_user (id, shop_id, email, password_hash, role) VALUES ($1, $2, $3, $4, $5)',
        [ownerId, shopId, `owner_${shopId.slice(0, 8)}@del.com`, 'hash', 'OWNER'],
      );

      const prodId = crypto.randomUUID();
      await client.query(
        'INSERT INTO product (id, shop_id, name, unit, price_paise) VALUES ($1, $2, $3, $4, $5)',
        [prodId, shopId, 'Rice 1kg', 'kg', 6000],
      );

      await client.query(
        'INSERT INTO product_cost (shop_id, product_id, avg_cost_paise) VALUES ($1, $2, $3)',
        [shopId, prodId, 5000],
      );

      const supplierId = crypto.randomUUID();
      await client.query(
        'INSERT INTO supplier (id, shop_id, name, phone) VALUES ($1, $2, $3, $4)',
        [supplierId, shopId, 'Rice Mills', '9988776655'],
      );

      // Delete the shop
      await client.query('DELETE FROM shop WHERE id = $1', [shopId]);

      // Assert product_cost and supplier are gone
      const pcRes = await client.query('SELECT 1 FROM product_cost WHERE shop_id = $1', [shopId]);
      assert.equal(pcRes.rowCount, 0);

      const supRes = await client.query('SELECT 1 FROM supplier WHERE shop_id = $1', [shopId]);
      assert.equal(supRes.rowCount, 0);

      await client.query('ROLLBACK');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });
});
