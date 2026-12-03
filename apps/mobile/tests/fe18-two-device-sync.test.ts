import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SyncEngine } from '@kirana/sync-core';
import type { PushOp, PullChange } from '@kirana/shared';
import { createTestDatabase, type AppDatabase } from '../src/db/testing';
import { ProductService } from '../src/services/product.service';
import { CustomerService } from '../src/services/customer.service';

interface ServerLogEntry {
  seq: number;
  change: PullChange;
}

function createInMemorySyncHub() {
  let seq = 0;
  const processed = new Map<string, string>();
  const billNos = new Set<string>();
  const customerNos = new Set<string>();
  const productMeta = new Map<string, { seq: number; deviceId: string }>();
  const log: ServerLogEntry[] = [];

  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);

    if (url.includes('/sync/push')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { deviceId: string; ops: any[] };
      const results: any[] = [];

      for (const op of body.ops) {
        if (processed.has(op.opId)) {
          results.push({ opId: op.opId, status: 'DUPLICATE' });
          continue;
        }

        if (op.type === 'CREATE_SALE') {
          const billNo = op.payload.sale.bill_no;
          if (billNos.has(billNo)) {
            results.push({ opId: op.opId, status: 'REJECTED', reason: 'BILL_NO_TAKEN' });
            continue;
          }
          billNos.add(billNo);
          if (op.type === 'ADD_STOCK') {
          processed.set(op.opId, 'APPLIED');
          seq++;
          log.push({
            seq,
            change: {
              entity: 'stock_movement',
              row: {
                id: op.payload.id,
                product_id: op.payload.product_id ?? op.payload.productId,
                created_by: 'owner',
                delta_milli: op.payload.delta_milli ?? op.payload.deltaMilli,
                reason: op.payload.reason,
                ref_id: op.payload.note ?? null,
                at: Date.now(),
              },
            },
          });
          results.push({ opId: op.opId, status: 'APPLIED' });
          continue;
        }

        processed.set(op.opId, 'APPLIED');
          seq++;
          log.push({ seq, change: { entity: 'sale', row: op.payload.sale } });
          for (const item of op.payload.items) {
            seq++;
            log.push({ seq, change: { entity: 'sale_item', row: item } });
          }
          results.push({ opId: op.opId, status: 'APPLIED' });
          continue;
        }

        if (op.type === 'CUSTOMER_CREATE') {
          const custNo = op.payload.customer_no;
          if (customerNos.has(custNo)) {
            results.push({ opId: op.opId, status: 'REJECTED', reason: 'CUSTOMER_NO_TAKEN' });
            continue;
          }
          customerNos.add(custNo);
          if (op.type === 'ADD_STOCK') {
          processed.set(op.opId, 'APPLIED');
          seq++;
          log.push({
            seq,
            change: {
              entity: 'stock_movement',
              row: {
                id: op.payload.id,
                product_id: op.payload.product_id ?? op.payload.productId,
                created_by: 'owner',
                delta_milli: op.payload.delta_milli ?? op.payload.deltaMilli,
                reason: op.payload.reason,
                ref_id: op.payload.note ?? null,
                at: Date.now(),
              },
            },
          });
          results.push({ opId: op.opId, status: 'APPLIED' });
          continue;
        }

        processed.set(op.opId, 'APPLIED');
          seq++;
          log.push({ seq, change: { entity: 'customer', row: op.payload } });
          results.push({ opId: op.opId, status: 'APPLIED' });
          continue;
        }

        if (op.type === 'PRODUCT_CREATE') {
          if (op.type === 'ADD_STOCK') {
          processed.set(op.opId, 'APPLIED');
          seq++;
          log.push({
            seq,
            change: {
              entity: 'stock_movement',
              row: {
                id: op.payload.id,
                product_id: op.payload.product_id ?? op.payload.productId,
                created_by: 'owner',
                delta_milli: op.payload.delta_milli ?? op.payload.deltaMilli,
                reason: op.payload.reason,
                ref_id: op.payload.note ?? null,
                at: Date.now(),
              },
            },
          });
          results.push({ opId: op.opId, status: 'APPLIED' });
          continue;
        }

        processed.set(op.opId, 'APPLIED');
          seq++;
          productMeta.set(op.payload.id, { seq, deviceId: body.deviceId });
          log.push({ seq, change: { entity: 'product', row: op.payload } });
          results.push({ opId: op.opId, status: 'APPLIED' });
          continue;
        }

        if (op.type === 'PRODUCT_PATCH') {
          const meta = productMeta.get(op.payload.id);
          const baseSeq = op.payload.baseSeq ?? 0;
          const conflicts: string[] = [];
          if (meta && meta.seq > baseSeq && meta.deviceId !== body.deviceId) {
            conflicts.push(...Object.keys(op.payload.patch));
          } else {
            seq++;
            productMeta.set(op.payload.id, { seq, deviceId: body.deviceId });
          }
          if (op.type === 'ADD_STOCK') {
          processed.set(op.opId, 'APPLIED');
          seq++;
          log.push({
            seq,
            change: {
              entity: 'stock_movement',
              row: {
                id: op.payload.id,
                product_id: op.payload.product_id ?? op.payload.productId,
                created_by: 'owner',
                delta_milli: op.payload.delta_milli ?? op.payload.deltaMilli,
                reason: op.payload.reason,
                ref_id: op.payload.note ?? null,
                at: Date.now(),
              },
            },
          });
          results.push({ opId: op.opId, status: 'APPLIED' });
          continue;
        }

        processed.set(op.opId, 'APPLIED');
          results.push({
            opId: op.opId,
            status: 'APPLIED',
            ...(conflicts.length > 0 ? { conflicts } : {}),
          });
          continue;
        }

        if (op.type === 'ADD_STOCK') {
          processed.set(op.opId, 'APPLIED');
          seq++;
          log.push({
            seq,
            change: {
              entity: 'stock_movement',
              row: {
                id: op.payload.id,
                product_id: op.payload.product_id ?? op.payload.productId,
                created_by: 'owner',
                delta_milli: op.payload.delta_milli ?? op.payload.deltaMilli,
                reason: op.payload.reason,
                ref_id: op.payload.note ?? null,
                at: Date.now(),
              },
            },
          });
          results.push({ opId: op.opId, status: 'APPLIED' });
          continue;
        }

        processed.set(op.opId, 'APPLIED');
        results.push({ opId: op.opId, status: 'APPLIED' });
      }

      return new Response(JSON.stringify({ results }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url.includes('/sync/pull')) {
      const parsedUrl = new URL(url);
      const cursor = Number(parsedUrl.searchParams.get('cursor') ?? '0');
      const limit = Number(parsedUrl.searchParams.get('limit') ?? '100');
      const slice = log.filter((e) => e.seq > cursor).slice(0, limit);
      const nextCursor = slice.length > 0 ? slice[slice.length - 1]!.seq : cursor;
      const hasMore = log.some((e) => e.seq > nextCursor);

      return new Response(
        JSON.stringify({
          changes: slice.map((s) => s.change),
          nextCursor,
          hasMore,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    return new Response('Not found', { status: 404 });
  };

  return { fetchImpl, billNos, customerNos };
}

function makeEngine(db: AppDatabase, deviceId: string, fetchImpl: typeof fetch): SyncEngine {
  return new SyncEngine({
    getServerUrl: () => 'https://sync.test',
    getAccessToken: () => 'tok',
    deviceId,
    fetchImpl,
    storage: {
      getPendingOps: async (limit) =>
        (await db.outbox.getPendingOps(limit)).map((r) => ({
          opId: r.op_id,
          type: r.type as PushOp['type'],
          payload: r.payload,
          attempts: r.attempts,
          nextRetryAt: r.next_retry_at,
        })),
      markApplied: (id) => db.outbox.markApplied(id),
      markRejected: (id, err) => db.outbox.markRejected(id, err),
      markRetry: (id, err, retryAt) => db.outbox.incrementAttempts(id, err, retryAt),
      getCursor: () => db.syncState.getCursor(),
      setCursor: (c) => db.syncState.setCursor(c),
      applyPulledChanges: (c) => db.applyPulledChanges(c),
    },
  });
}

describe('FE-18: Two-Device Client Sync & Convergence', () => {
  it('syncs 50 offline sales and 10 offline customers per device with zero number collisions', async () => {
    const hub = createInMemorySyncHub();
    const dbA = await createTestDatabase();
    const dbB = await createTestDatabase();
    await dbA.syncState.setDeviceCode('D1');
    await dbB.syncState.setDeviceCode('D2');

    const prodSvcA = new ProductService(dbA);
    const prodSvcB = new ProductService(dbB);
    const custSvcA = new CustomerService(dbA);
    const custSvcB = new CustomerService(dbB);

    const prodA = await prodSvcA.createProduct({
      name: 'Salt A',
      unit: 'kg',
      price_paise: 2000,
      initial_stock_milli: 100000,
    });
    const prodB = await prodSvcB.createProduct({
      name: 'Sugar B',
      unit: 'kg',
      price_paise: 4500,
      initial_stock_milli: 100000,
    });

    for (let i = 0; i < 10; i++) {
      await custSvcA.createCustomer({ name: `Cust A-${i}` });
      await custSvcB.createCustomer({ name: `Cust B-${i}` });
    }
    for (let i = 0; i < 50; i++) {
      await dbA.sales.executeCheckout({
        payment: 'CASH',
        items: [{ productId: prodA, qtyMilli: 1000, unitPricePaise: 2000 }],
      });
      await dbB.sales.executeCheckout({
        payment: 'UPI',
        items: [{ productId: prodB, qtyMilli: 1000, unitPricePaise: 4500 }],
      });
    }

    const engA = makeEngine(dbA, 'dev-a', hub.fetchImpl);
    const engB = makeEngine(dbB, 'dev-b', hub.fetchImpl);

    // Push & pull until both outboxes drain (50 ops per batch)
    const r1 = await engA.syncOnce();
    assert.equal(r1.ok, true, r1.error);
    const r2 = await engA.syncOnce();
    assert.equal(r2.ok, true, r2.error);
    const r3 = await engB.syncOnce();
    assert.equal(r3.ok, true, r3.error);
    const r4 = await engB.syncOnce();
    assert.equal(r4.ok, true, r4.error);
    // Final pull on A to receive B's changes
    const r5 = await engA.syncOnce();
    assert.equal(r5.ok, true, r5.error);

    assert.equal(hub.billNos.size, 100);
    assert.equal(hub.customerNos.size, 20);
    assert.equal(await dbA.outbox.getPendingCount(), 0);
    assert.equal(await dbB.outbox.getPendingCount(), 0);
    assert.equal(await dbA.customers.count(), 20);
    assert.equal(await dbB.customers.count(), 20);
  });

  it('isolates a poison BILL_NO_TAKEN op and reports field conflict on concurrent patch', async () => {
    const hub = createInMemorySyncHub();
    const dbA = await createTestDatabase();
    const dbB = await createTestDatabase();
    await dbA.syncState.setDeviceCode('D1');
    await dbB.syncState.setDeviceCode('D1'); // Deliberately collide prefix D1 to force BILL_NO_TAKEN

    const prodSvcA = new ProductService(dbA);
    const prodId = await prodSvcA.createProduct({
      name: 'Tea',
      unit: 'pc',
      price_paise: 1000,
      initial_stock_milli: 50000,
    });
    await dbA.sales.executeCheckout({
      payment: 'CASH',
      items: [{ productId: prodId, qtyMilli: 1000, unitPricePaise: 1000 }],
    });

    const engA = makeEngine(dbA, 'dev-a', hub.fetchImpl);
    await engA.syncOnce();

    // Device B pulls product, then creates a colliding D1-000001 sale AND a conflicting patch
    const engB = makeEngine(dbB, 'dev-b', hub.fetchImpl);
    await engB.syncOnce();

    // Force a colliding D1-000001 bill_no poison op alongside a conflicting PRODUCT_PATCH
    const saleRes = await dbB.sales.executeCheckout({
      payment: 'CASH',
      items: [{ productId: prodId, qtyMilli: 1000, unitPricePaise: 1000 }],
    });
    assert.ok(saleRes.billNo.startsWith('D1-'));
    await dbB.outbox.enqueue({
      op_id: '66666666-6666-4666-8666-666666666666',
      type: 'CREATE_SALE',
      payload: {
        sale: { id: '77777777-7777-4777-8777-777777777777', bill_no: 'D1-000001', total_paise: 1000, payment: 'CASH', sold_at: Date.now() },
        items: [],
      },
    });
    await dbB.outbox.enqueue({
      op_id: '55555555-5555-4555-8555-555555555555',
      type: 'PRODUCT_PATCH',
      payload: { id: prodId, patch: { price_paise: 1200 }, baseSeq: 0 },
    });

    const resB = await engB.syncOnce();
    assert.equal(resB.ok, true);
    assert.equal(resB.rejected, 1); // Colliding D1-000001 rejected
    assert.equal(resB.pushed, 2); // Valid sale + conflicting patch both applied in same batch
    assert.deepEqual(resB.conflicts?.[0]?.fields, ['price_paise']);
  });
});
