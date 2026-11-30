import { test, describe, after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { getDbPool, closeDbPool } from '../src/db/index.js';
import { buildApp } from '../src/app.js';
import { signAccessToken } from '../src/security/jwt.service.js';
import { OP_TYPES, SYNC_STATUS, REJECT_REASON, ROLE_DEFAULT_PERMISSIONS } from '@kirana/shared';

describe('BE-26 & BE-31: Server Push Permission Enforcement & Role-Filtered Pull', () => {
  let app: FastifyInstance;
  const pool = getDbPool();

  const shopId = crypto.randomUUID();
  const ownerId = crypto.randomUUID();
  const salesmanId = crypto.randomUUID();
  const storemanId = crypto.randomUUID();

  let ownerToken: string;
  let salesmanToken: string;
  let storemanToken: string;

  before(async () => {
    app = buildApp();
    await app.ready();

    const client = await pool.connect();
    try {
      await client.query('INSERT INTO shop (id, name, last_seq) VALUES ($1, $2, 0)', [
        shopId,
        'Test Sync Wholesaler',
      ]);

      // 1. Owner
      await client.query(
        'INSERT INTO app_user (id, shop_id, email, password_hash, role, active) VALUES ($1, $2, $3, $4, $5, true)',
        [ownerId, shopId, `owner_${shopId.slice(0, 8)}@test.com`, 'hash', 'OWNER'],
      );

      // 2. Salesman
      await client.query(
        `INSERT INTO app_user (id, shop_id, username, password_hash, role, permissions, active)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, true)`,
        [
          salesmanId,
          shopId,
          `salesman_${shopId.slice(0, 8)}`,
          'pin_hash',
          'SALESMAN',
          JSON.stringify(ROLE_DEFAULT_PERMISSIONS.SALESMAN),
        ],
      );

      // 3. Storeman
      await client.query(
        `INSERT INTO app_user (id, shop_id, username, password_hash, role, permissions, active)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, true)`,
        [
          storemanId,
          shopId,
          `storeman_${shopId.slice(0, 8)}`,
          'pin_hash',
          'STOREMAN',
          JSON.stringify(ROLE_DEFAULT_PERMISSIONS.STOREMAN),
        ],
      );
    } finally {
      client.release();
    }

    ownerToken = signAccessToken({ userId: ownerId, shopId, role: 'OWNER' });
    salesmanToken = signAccessToken({ userId: salesmanId, shopId, role: 'SALESMAN' });
    storemanToken = signAccessToken({ userId: storemanId, shopId, role: 'STOREMAN' });
  });

  after(async () => {
    await app.close();
    await closeDbPool();
  });

  test('should reject deactivated user with 403 ACCOUNT_DISABLED on push (§BE-26)', async () => {
    const client = await pool.connect();
    try {
      await client.query('UPDATE app_user SET active = false WHERE id = $1', [salesmanId]);

      const res = await app.inject({
        method: 'POST',
        url: '/sync/push',
        headers: { authorization: `Bearer ${salesmanToken}` },
        payload: {
          deviceId: 'dev_1',
          ops: [
            {
              opId: crypto.randomUUID(),
              type: OP_TYPES.ADD_STOCK,
              payload: {
                id: crypto.randomUUID(),
                product_id: crypto.randomUUID(),
                delta_milli: 1000,
                reason: 'PURCHASE',
                at: Date.now(),
              },
            },
          ],
        },
      });

      assert.equal(res.statusCode, 403);
      const body = JSON.parse(res.body);
      assert.equal(body.error, 'ACCOUNT_DISABLED');
    } finally {
      // Re-enable salesman
      await client.query('UPDATE app_user SET active = true WHERE id = $1', [salesmanId]);
      client.release();
    }
  });

  test('should return FORBIDDEN for owner-only ops sent by staff (§BE-26)', async () => {
    // 1. Salesman attempts PRODUCT_CREATE (Owner only)
    const forbiddenOpId = crypto.randomUUID();
    const res = await app.inject({
      method: 'POST',
      url: '/sync/push',
      headers: { authorization: `Bearer ${salesmanToken}` },
      payload: {
        deviceId: 'dev_salesman_1',
        ops: [
          {
            opId: forbiddenOpId,
            type: OP_TYPES.PRODUCT_CREATE,
            payload: {
              id: crypto.randomUUID(),
              name: 'Hacked Product',
              unit: 'pc',
              price_paise: 5000,
              low_stock_milli: 1000,
            },
          },
        ],
      },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.results.length, 1);
    assert.equal(body.results[0].opId, forbiddenOpId);
    assert.equal(body.results[0].status, SYNC_STATUS.REJECTED);
    assert.equal(body.results[0].reason, REJECT_REASON.FORBIDDEN);

    // Verify product was not inserted
    const checkRes = await pool.query('SELECT 1 FROM product WHERE shop_id = $1 AND name = $2', [
      shopId,
      'Hacked Product',
    ]);
    assert.equal(checkRes.rowCount, 0);

    // 2. Storeman attempts CREATE_SALE (Salesman only)
    const storemanOpId = crypto.randomUUID();
    const saleId = crypto.randomUUID();
    const storemanRes = await app.inject({
      method: 'POST',
      url: '/sync/push',
      headers: { authorization: `Bearer ${storemanToken}` },
      payload: {
        deviceId: 'dev_storeman_1',
        ops: [
          {
            opId: storemanOpId,
            type: OP_TYPES.CREATE_SALE,
            payload: {
              sale: {
                id: saleId,
                total_paise: 1000,
                payment: 'CASH',
                sold_at: Date.now(),
              },
              items: [
                {
                  id: crypto.randomUUID(),
                  sale_id: saleId,
                  product_id: crypto.randomUUID(),
                  qty_milli: 1000,
                  unit_price_paise: 1000,
                  line_total_paise: 1000,
                },
              ],
              movements: [
                {
                  id: crypto.randomUUID(),
                  product_id: crypto.randomUUID(),
                  delta_milli: -1000,
                  reason: 'SALE',
                  at: Date.now(),
                },
              ],
            },
          },
        ],
      },
    });

    assert.equal(storemanRes.statusCode, 200);
    const storemanBody = JSON.parse(storemanRes.body);
    assert.equal(storemanBody.results[0].status, SYNC_STATUS.REJECTED);
    assert.equal(storemanBody.results[0].reason, REJECT_REASON.FORBIDDEN);
  });

  test('should advance nextCursor even if zero rows are visible to salesman (§6.1, §BE-31)', async () => {
    // 1. Owner creates a supplier and a product purchase (owner-only data)
    const supplierId = crypto.randomUUID();
    await app.inject({
      method: 'POST',
      url: '/sync/push',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        deviceId: 'dev_owner',
        ops: [
          {
            opId: crypto.randomUUID(),
            type: OP_TYPES.SUPPLIER_CREATE,
            payload: {
              id: supplierId,
              name: 'Wholesale Grain Millers',
              phone: '9876543210',
            },
          },
        ],
      },
    });

    const prodId = crypto.randomUUID();
    const createRes = await app.inject({
      method: 'POST',
      url: '/sync/push',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        deviceId: 'dev_owner',
        ops: [
          {
            opId: crypto.randomUUID(),
            type: OP_TYPES.PURCHASE_CREATE,
            payload: {
              id: crypto.randomUUID(),
              supplier_id: supplierId,
              total_paise: 10000,
              bought_at: Date.now(),
              items: [
                {
                  id: crypto.randomUUID(),
                  product_id: prodId,
                  qty_milli: 10000,
                  unit_cost_paise: 1000,
                },
              ],
            },
          },
        ],
      },
    });
    assert.equal(createRes.statusCode, 200);

    // 2. Read latest seq in shop
    const shopRes = await pool.query<{ last_seq: string }>('SELECT last_seq FROM shop WHERE id = $1', [
      shopId,
    ]);
    const latestSeq = Number(shopRes.rows[0]?.last_seq);
    assert.ok(latestSeq > 0);

    // 3. Storeman pulls from cursor = 0.
    // Storeman cannot see purchase, purchase_item, product_cost, etc.
    const pullRes = await app.inject({
      method: 'GET',
      url: `/sync/pull?cursor=0&limit=500`,
      headers: { authorization: `Bearer ${storemanToken}` },
    });

    assert.equal(pullRes.statusCode, 200);
    const pullBody = JSON.parse(pullRes.body);

    // Next cursor MUST advance to latestSeq scanned, even if changes array is empty or smaller!
    assert.equal(pullBody.nextCursor, latestSeq, 'Scanned cursor must advance to highest seq scanned');

    // And verify NO purchase or cost rows leaked in changes
    for (const change of pullBody.changes) {
      assert.notEqual(change.entity, 'purchase');
      assert.notEqual(change.entity, 'purchase_item');
      assert.notEqual(change.entity, 'product_cost');
      assert.notEqual(change.entity, 'sale_item_cost');
    }
  });

  test('should flag sale with PRICE_DIFF if salesman sells below catalog without permission (§BE-28)', async () => {
    // 1. Owner creates a product priced at ₹100.00 (10000 paise)
    const prodId = crypto.randomUUID();
    const prodOpId = crypto.randomUUID();
    await app.inject({
      method: 'POST',
      url: '/sync/push',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        deviceId: 'dev_owner',
        ops: [
          {
            opId: prodOpId,
            type: OP_TYPES.PRODUCT_CREATE,
            payload: {
              id: prodId,
              name: 'Basmati Rice 1kg',
              unit: 'kg',
              price_paise: 10000,
              low_stock_milli: 5000,
            },
          },
        ],
      },
    });

    // 2. Salesman sells it at ₹80.00 (8000 paise, 20% discount when default allowed is 0%)
    const saleId = crypto.randomUUID();
    const saleOpId = crypto.randomUUID();
    const saleRes = await app.inject({
      method: 'POST',
      url: '/sync/push',
      headers: { authorization: `Bearer ${salesmanToken}` },
      payload: {
        deviceId: 'dev_salesman_1',
        ops: [
          {
            opId: saleOpId,
            type: OP_TYPES.CREATE_SALE,
            payload: {
              sale: {
                id: saleId,
                total_paise: 8000,
                payment: 'CASH',
                sold_at: Date.now(),
              },
              items: [
                {
                  id: crypto.randomUUID(),
                  sale_id: saleId,
                  product_id: prodId,
                  qty_milli: 1000,
                  unit_price_paise: 8000,
                  line_total_paise: 8000,
                },
              ],
              movements: [
                {
                  id: crypto.randomUUID(),
                  product_id: prodId,
                  delta_milli: -1000,
                  reason: 'SALE',
                  at: Date.now(),
                },
              ],
            },
          },
        ],
      },
    });

    // Sale itself is NOT rejected (§BE-28: Real-world sales are never lost)
    assert.equal(saleRes.statusCode, 200);
    const saleBody = JSON.parse(saleRes.body);
    assert.equal(saleBody.results[0].status, SYNC_STATUS.APPLIED);

    // But a sale_flag row 'PRICE_DIFF' MUST exist in DB for the owner's review queue
    const flagRes = await pool.query(
      'SELECT code, detail FROM sale_flag WHERE shop_id = $1 AND sale_id = $2',
      [shopId, saleId],
    );
    assert.equal(flagRes.rowCount, 1);
    assert.equal(flagRes.rows[0].code, 'PRICE_DIFF');
  });
});
