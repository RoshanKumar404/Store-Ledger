import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  OP_TYPES,
  PROTOCOL_HEADER,
  PROTOCOL_VERSION,
  REJECT_REASON,
  ROLE_DEFAULT_PERMISSIONS,
  SYNC_STATUS,
} from '@kirana/shared';
import { buildApp } from '../src/app.js';
import { getDbPool } from '../src/db/index.js';
import { hashPassword, signAccessToken } from '../src/security/index.js';

interface InMemoryState {
  shops: Map<string, { id: string; name: string; last_seq: number }>;
  users: Map<string, any>;
  devices: Array<{ id: string; shop_id: string; device_id: string; device_code: string; retired: boolean }>;
  products: Map<string, any>;
  customers: Map<string, any>;
  sales: Map<string, any>;
  saleItems: any[];
  stockLevels: Map<string, any>;
  processedOps: Map<string, { payload_hash: string; status: string; result: any }>;
  changeLog: Array<{ shop_id: string; seq: number; entity: string; entity_id: string; op_id: string }>;
}

function createInMemoryPoolStub(state: InMemoryState) {
  const execQuery = async (sql: string, params: any[] = []) => {
    const q = sql.replace(/\s+/g, ' ').trim();

    if (/^(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK TO SAVEPOINT)/.test(q)) {
      return { rows: [], rowCount: 0 };
    }

    if (q.startsWith('SELECT id, shop_id, role, permissions, active')) {
      const [id, shopId] = params;
      const u = state.users.get(id);
      return { rows: u && u.shop_id === shopId ? [u] : [], rowCount: u && u.shop_id === shopId ? 1 : 0 };
    }

    if (q.startsWith('SELECT password_hash FROM app_user WHERE id = $1')) {
      const u = state.users.get(params[0]);
      return { rows: u ? [{ password_hash: u.password_hash }] : [], rowCount: u ? 1 : 0 };
    }

    if (q.startsWith('SELECT id, email, password_hash, role, active FROM app_user WHERE id = $1')) {
      const u = state.users.get(params[0]);
      return { rows: u ? [u] : [], rowCount: u ? 1 : 0 };
    }

    if (q.startsWith('DELETE FROM shop WHERE id = $1')) {
      const shopId = params[0];
      state.shops.delete(shopId);
      state.devices = state.devices.filter((d) => d.shop_id !== shopId);
      for (const [k, u] of state.users.entries()) {
        if (u.shop_id === shopId) state.users.delete(k);
      }
      return { rows: [], rowCount: 1 };
    }

    if (q.startsWith('SELECT payload_hash, status FROM processed_op')) {
      const key = `${params[0]}:${params[1]}`;
      const row = state.processedOps.get(key);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }

    if (q.startsWith('INSERT INTO processed_op')) {
      const [shopId, opId, payloadHash, status, result] = params;
      const key = `${shopId}:${opId}`;
      if (!state.processedOps.has(key)) {
        state.processedOps.set(key, { payload_hash: payloadHash, status, result });
      }
      return { rows: [], rowCount: 1 };
    }

    if (q.startsWith('UPDATE shop SET last_seq = last_seq + 1')) {
      const shop = state.shops.get(params[0])!;
      shop.last_seq += 1;
      return { rows: [{ last_seq: String(shop.last_seq) }], rowCount: 1 };
    }

    if (q.startsWith('INSERT INTO change_log')) {
      const [shop_id, seq, entity, entity_id, op_id] = params;
      state.changeLog.push({ shop_id, seq: Number(seq), entity, entity_id, op_id });
      return { rows: [], rowCount: 1 };
    }

    if (q.startsWith('SELECT device_code, retired FROM device')) {
      const [shopId, deviceId] = params;
      const dev = state.devices.find((d) => d.shop_id === shopId && d.device_id === deviceId);
      return { rows: dev ? [{ device_code: dev.device_code, retired: dev.retired }] : [], rowCount: dev ? 1 : 0 };
    }

    if (q.startsWith('INSERT INTO product')) {
      const [id, shop_id, name, unit, price_paise, low_stock_milli, barcode] = params;
      if (!state.products.has(id)) {
        state.products.set(id, {
          id,
          shop_id,
          name,
          unit,
          price_paise,
          cost_paise: 1500,
          low_stock_milli,
          barcode,
          deleted_at: null,
        });
      }
      return { rows: [], rowCount: 1 };
    }

    if (q.startsWith('SELECT id FROM customer WHERE shop_id = $1 AND customer_no = $2')) {
      const [shopId, customerNo, id] = params;
      const dup = [...state.customers.values()].find(
        (c) => c.shop_id === shopId && c.customer_no === customerNo && c.id !== id,
      );
      return { rows: dup ? [{ id: dup.id }] : [], rowCount: dup ? 1 : 0 };
    }

    if (q.startsWith('INSERT INTO customer')) {
      const [id, shop_id, customer_no, name, phone] = params;
      if (!state.customers.has(id)) {
        state.customers.set(id, { id, shop_id, customer_no, name, phone, balance_paise: 0, deleted_at: null });
      }
      return { rows: [], rowCount: 1 };
    }

    if (q.startsWith('SELECT id FROM sale WHERE shop_id = $1 AND bill_no = $2')) {
      const [shopId, billNo, id] = params;
      const dup = [...state.sales.values()].find(
        (s) => s.shop_id === shopId && s.bill_no === billNo && s.id !== id,
      );
      return { rows: dup ? [{ id: dup.id }] : [], rowCount: dup ? 1 : 0 };
    }

    if (q.startsWith('INSERT INTO sale (')) {
      const [id, shop_id, bill_no, customer_id, created_by, total_paise, payment, sold_at] = params;
      state.sales.set(id, {
        id,
        shop_id,
        bill_no,
        customer_id,
        created_by,
        total_paise,
        payment,
        sold_at,
        deleted_at: null,
      });
      return { rows: [], rowCount: 1 };
    }

    if (q.startsWith('INSERT INTO sale_item')) {
      state.saleItems.push({ sale_id: params[1], product_id: params[2], qty_milli: params[3] });
      return { rows: [], rowCount: 1 };
    }

    if (q.startsWith('SELECT cost_paise, price_paise FROM product')) {
      const p = state.products.get(params[1]);
      return { rows: p ? [{ cost_paise: p.cost_paise, price_paise: p.price_paise }] : [], rowCount: p ? 1 : 0 };
    }

    if (q.startsWith('INSERT INTO stock_level')) {
      const [shop_id, product_id, delta] = params;
      const key = `${shop_id}:${product_id}`;
      const prev = state.stockLevels.get(key)?.stock_milli ?? 0;
      state.stockLevels.set(key, { shop_id, product_id, stock_milli: prev + delta });
      return { rows: [], rowCount: 1 };
    }

    if (q.startsWith('SELECT stock_milli FROM stock_level')) {
      const s = state.stockLevels.get(`${params[0]}:${params[1]}`);
      return { rows: s ? [{ stock_milli: s.stock_milli }] : [], rowCount: s ? 1 : 0 };
    }

    if (q.startsWith('INSERT INTO stock_movement') || q.startsWith('INSERT INTO customer_ledger')) {
      return { rows: [], rowCount: 1 };
    }

    if (q.startsWith('SELECT seq, entity, entity_id FROM change_log')) {
      const [shopId, cursor, limit] = params;
      const rows = state.changeLog
        .filter((e) => e.shop_id === shopId && e.seq > Number(cursor))
        .sort((a, b) => a.seq - b.seq)
        .slice(0, Number(limit))
        .map((e) => ({ seq: String(e.seq), entity: e.entity, entity_id: e.entity_id }));
      return { rows, rowCount: rows.length };
    }

    if (q.includes('FROM product WHERE shop_id = $1 AND id = $2')) {
      const p = state.products.get(params[1]);
      return { rows: p && p.shop_id === params[0] ? [p] : [], rowCount: p && p.shop_id === params[0] ? 1 : 0 };
    }

    if (q.includes('FROM customer WHERE shop_id = $1 AND id = $2')) {
      const c = state.customers.get(params[1]);
      return { rows: c && c.shop_id === params[0] ? [c] : [], rowCount: c && c.shop_id === params[0] ? 1 : 0 };
    }

    if (q.includes('FROM sale WHERE shop_id = $1 AND id = $2')) {
      const s = state.sales.get(params[1]);
      return { rows: s && s.shop_id === params[0] ? [s] : [], rowCount: s && s.shop_id === params[0] ? 1 : 0 };
    }

    if (q.includes('FROM sale_item WHERE sale_id = $1')) {
      const rows = state.saleItems.filter((i) => i.sale_id === params[0]);
      return { rows, rowCount: rows.length };
    }

    if (q.includes('FROM stock_level WHERE shop_id = $1 AND product_id = $2')) {
      const s = state.stockLevels.get(`${params[0]}:${params[1]}`);
      return { rows: s ? [s] : [], rowCount: s ? 1 : 0 };
    }

    return { rows: [], rowCount: 0 };
  };

  return {
    query: execQuery,
    connect: async () => ({
      query: execQuery,
      release: () => {},
    }),
  };
}

describe('BE-12 & BE-41: Sync Integration, Device Prefixes, Role Pull & Account Deletion', () => {
  let app: FastifyInstance;
  let origQuery: any;
  let origConnect: any;
  let state: InMemoryState;
  let ownerToken: string;
  let salesmanToken: string;

  const shopId = crypto.randomUUID();
  const ownerId = crypto.randomUUID();
  const salesmanId = crypto.randomUUID();
  const devA = 'device-a-uuid';
  const devB = 'device-b-uuid';
  const devRetired = 'device-retired-uuid';

  before(async () => {
    const ownerPassHash = await hashPassword('OwnerPass123!');
    state = {
      shops: new Map([[shopId, { id: shopId, name: 'Test Kirana', last_seq: 0 }]]),
      users: new Map([
        [
          ownerId,
          {
            id: ownerId,
            shop_id: shopId,
            email: 'owner@test.local',
            password_hash: ownerPassHash,
            role: 'OWNER',
            permissions: ROLE_DEFAULT_PERMISSIONS.OWNER,
            active: true,
            version: 1,
          },
        ],
        [
          salesmanId,
          {
            id: salesmanId,
            shop_id: shopId,
            email: null,
            password_hash: 'pinhash',
            role: 'SALESMAN',
            permissions: ROLE_DEFAULT_PERMISSIONS.SALESMAN,
            active: true,
            version: 1,
          },
        ],
      ]),
      devices: [
        { id: crypto.randomUUID(), shop_id: shopId, device_id: devA, device_code: 'D1', retired: false },
        { id: crypto.randomUUID(), shop_id: shopId, device_id: devB, device_code: 'D2', retired: false },
        { id: crypto.randomUUID(), shop_id: shopId, device_id: devRetired, device_code: 'D3', retired: true },
      ],
      products: new Map(),
      customers: new Map(),
      sales: new Map(),
      saleItems: [],
      stockLevels: new Map(),
      processedOps: new Map(),
      changeLog: [],
    };

    const pool = getDbPool() as any;
    origQuery = pool.query;
    origConnect = pool.connect;
    const stub = createInMemoryPoolStub(state);
    pool.query = stub.query;
    pool.connect = stub.connect;

    app = buildApp({ logger: false });
    await app.ready();

    ownerToken = signAccessToken({ userId: ownerId, shopId, role: 'OWNER' });
    salesmanToken = signAccessToken({ userId: salesmanId, shopId, role: 'SALESMAN' });
  });

  after(async () => {
    const pool = getDbPool() as any;
    pool.query = origQuery;
    pool.connect = origConnect;
    await app.close();
  });

  it('BE-12: two devices push and pull product, customer, and sale with idempotency', async () => {
    const productId = crypto.randomUUID();
    const customerId = crypto.randomUUID();
    const saleId = crypto.randomUUID();
    const opProduct = crypto.randomUUID();

    // Device A creates product & customer C-A-0001
    const pushA = await app.inject({
      method: 'POST',
      url: '/sync/push',
      headers: { authorization: `Bearer ${ownerToken}`, [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) },
      payload: {
        deviceId: devA,
        ops: [
          {
            opId: opProduct,
            type: OP_TYPES.PRODUCT_CREATE,
            payload: { id: productId, name: 'Atta 5kg', unit: 'pcs', price_paise: 25000, low_stock_milli: 1000 },
          },
          {
            opId: crypto.randomUUID(),
            type: OP_TYPES.CUSTOMER_CREATE,
            payload: { id: customerId, customer_no: 'D1-C0001', name: 'Ramesh' },
          },
        ],
      },
    });
    assert.equal(pushA.statusCode, 200);
    assert.equal(pushA.json().results[0].status, SYNC_STATUS.APPLIED);
    assert.equal(pushA.json().results[1].status, SYNC_STATUS.APPLIED);

    // Re-push same opId -> DUPLICATE
    const dupPush = await app.inject({
      method: 'POST',
      url: '/sync/push',
      headers: { authorization: `Bearer ${ownerToken}`, [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) },
      payload: {
        deviceId: devA,
        ops: [
          {
            opId: opProduct,
            type: OP_TYPES.PRODUCT_CREATE,
            payload: { id: productId, name: 'Atta 5kg', unit: 'pcs', price_paise: 25000, low_stock_milli: 1000 },
          },
        ],
      },
    });
    assert.equal(dupPush.statusCode, 200);
    assert.equal(dupPush.json().results[0].status, SYNC_STATUS.DUPLICATE);

    // Device B pulls changes from A and pushes its own sale B-0001
    const pullB = await app.inject({
      method: 'GET',
      url: '/sync/pull?cursor=0&limit=50',
      headers: { authorization: `Bearer ${ownerToken}`, [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) },
    });
    assert.equal(pullB.statusCode, 200);
    assert.equal(pullB.json().changes.length, 2);

    const pushB = await app.inject({
      method: 'POST',
      url: '/sync/push',
      headers: { authorization: `Bearer ${ownerToken}`, [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) },
      payload: {
        deviceId: devB,
        ops: [
          {
            opId: crypto.randomUUID(),
            type: OP_TYPES.CREATE_SALE,
            payload: {
              sale: {
                id: saleId,
                bill_no: 'D2-000001',
                customer_id: customerId,
                total_paise: 25000,
                payment: 'CASH',
                sold_at: Date.now(),
              },
              items: [
                {
                  id: crypto.randomUUID(),
                  sale_id: saleId,
                  product_id: productId,
                  qty_milli: 1000,
                  unit_price_paise: 25000,
                  line_total_paise: 25000,
                },
              ],
              movements: [
                {
                  id: crypto.randomUUID(),
                  product_id: productId,
                  delta_milli: -1000,
                  reason: 'SALE',
                  ref_id: saleId,
                  at: Date.now(),
                },
              ],
            },
          },
        ],
      },
    });
    assert.equal(pushB.statusCode, 200);
    assert.equal(pushB.json().results[0].status, SYNC_STATUS.APPLIED);
  });

  it('BE-41: rejects tampered bill_no prefix and retired devices, and hides cost/foreign sales on salesman pull', async () => {
    // Tampered prefix: device A trying to push B-0099
    const tampered = await app.inject({
      method: 'POST',
      url: '/sync/push',
      headers: { authorization: `Bearer ${ownerToken}`, [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) },
      payload: {
        deviceId: devA,
        ops: [
          {
            opId: crypto.randomUUID(),
            type: OP_TYPES.CUSTOMER_CREATE,
            payload: { id: crypto.randomUUID(), customer_no: 'D2-C0099', name: 'Spoof' },
          },
        ],
      },
    });
    assert.equal(tampered.statusCode, 200);
    assert.equal(tampered.json().results[0].status, SYNC_STATUS.REJECTED);
    assert.equal(tampered.json().results[0].reason, REJECT_REASON.FORBIDDEN);

    // Retired device trying to push C-0001
    const retired = await app.inject({
      method: 'POST',
      url: '/sync/push',
      headers: { authorization: `Bearer ${ownerToken}`, [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) },
      payload: {
        deviceId: devRetired,
        ops: [
          {
            opId: crypto.randomUUID(),
            type: OP_TYPES.CUSTOMER_CREATE,
            payload: { id: crypto.randomUUID(), customer_no: 'D3-C0001', name: 'OldDev' },
          },
        ],
      },
    });
    assert.equal(retired.statusCode, 200);
    assert.equal(retired.json().results[0].status, SYNC_STATUS.REJECTED);
    assert.equal(retired.json().results[0].reason, REJECT_REASON.FORBIDDEN);

    // Salesman pull must strip cost_paise and exclude owner's foreign sale
    const salesmanPull = await app.inject({
      method: 'GET',
      url: '/sync/pull?cursor=0&limit=50',
      headers: { authorization: `Bearer ${salesmanToken}`, [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) },
    });
    assert.equal(salesmanPull.statusCode, 200);
    const changes = salesmanPull.json().changes as Array<{ entity: string; row: any }>;
    for (const ch of changes) {
      assert.equal('cost_paise' in ch.row, false, 'Salesman pull must never include cost_paise');
      if (ch.entity === 'sale') {
        assert.equal(ch.row.created_by, salesmanId, 'Salesman must not receive foreign sales');
      }
    }
  });

  it('BE-41: DELETE /auth/account cascades shop deletion leaving zero device rows', async () => {
    assert.ok(state.devices.length > 0);
    const res = await app.inject({
      method: 'DELETE',
      url: '/account',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { password: 'OwnerPass123!' },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(state.devices.length, 0);
    assert.equal(state.shops.size, 0);
  });
});
