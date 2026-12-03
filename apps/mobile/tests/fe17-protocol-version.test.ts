import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { SyncEngine } from '@kirana/sync-core';
import type { PushOp } from '@kirana/shared';
import { createTestDatabase, type AppDatabase } from '../src/db/testing';
import { ProductService } from '../src/services/product.service';
import { useSessionStore } from '../src/store/session.store';
import { runSyncCycle } from '../src/services/sync.service';

describe('FE-17: Protocol Version 426 Handling', () => {
  let db: AppDatabase;
  let productService: ProductService;

  beforeEach(async () => {
    db = await createTestDatabase();
    productService = new ProductService(db);
  });

  it('returns upgradeRequired=true on HTTP 426 without incrementing attempts or losing local data', async () => {
    const prodId = await productService.createProduct({
      name: 'Tata Salt',
      unit: 'kg',
      price_paise: 2800,
      initial_stock_milli: 5000,
    });

    const pendingBefore = await db.outbox.getPendingOps(50);
    assert.equal(pendingBefore.length, 2);
    assert.equal(pendingBefore[0]!.attempts, 0);

    const engine = new SyncEngine({
      getServerUrl: () => 'https://example.test',
      getAccessToken: () => 'test-token',
      deviceId: 'dev-test-1',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ error: { code: 'UPGRADE_REQUIRED', message: 'Update app' } }),
          { status: 426, headers: { 'Content-Type': 'application/json' } },
        ),
      storage: {
        getPendingOps: async (limit) => {
          const rows = await db.outbox.getPendingOps(limit);
          return rows.map((row) => ({
            opId: row.op_id,
            type: row.type as PushOp['type'],
            payload: row.payload,
            attempts: row.attempts,
            nextRetryAt: row.next_retry_at,
          }));
        },
        markApplied: (opId) => db.outbox.markApplied(opId),
        markRejected: (opId, error) => db.outbox.markRejected(opId, error),
        markRetry: (opId, error, nextRetryAt) => db.outbox.incrementAttempts(opId, error, nextRetryAt),
        getCursor: () => db.syncState.getCursor(),
        setCursor: (cursor) => db.syncState.setCursor(cursor),
        applyPulledChanges: (changes) => db.applyPulledChanges(changes),
      },
    });

    const result = await engine.syncOnce();
    assert.equal(result.ok, false);
    assert.equal(result.upgradeRequired, true);

    const pendingAfter = await db.outbox.getPendingOps(50);
    assert.equal(pendingAfter.length, 2);
    assert.equal(pendingAfter[0]!.attempts, 0);

    const savedProduct = await db.products.findById(prodId);
    assert.ok(savedProduct);
    assert.equal(savedProduct.name, 'Tata Salt');
  });

  it('returns upgradeRequired=true on HTTP 426 during pull when outbox is empty', async () => {
    const engine = new SyncEngine({
      getServerUrl: () => 'https://example.test',
      getAccessToken: () => 'test-token',
      deviceId: 'dev-test-2',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ error: { code: 'UPGRADE_REQUIRED', message: 'Update app' } }),
          { status: 426, headers: { 'Content-Type': 'application/json' } },
        ),
      storage: {
        getPendingOps: async () => [],
        markApplied: async () => {},
        markRejected: async () => {},
        markRetry: async () => {},
        getCursor: () => db.syncState.getCursor(),
        setCursor: (cursor) => db.syncState.setCursor(cursor),
        applyPulledChanges: (changes) => db.applyPulledChanges(changes),
      },
    });

    const result = await engine.syncOnce();
    assert.equal(result.ok, false);
    assert.equal(result.upgradeRequired, true);
  });

  it('short-circuits runSyncCycle when upgradeRequired is true without wiping session', async () => {
    useSessionStore.setState({
      isAuthenticated: true,
      accessToken: 'test-token',
      upgradeRequired: true,
    });
    const res = await runSyncCycle();
    assert.equal(res.ok, false);
    assert.equal(res.upgradeRequired, true);
    assert.equal(useSessionStore.getState().isAuthenticated, true);
    useSessionStore.setState({ upgradeRequired: false, isAuthenticated: false, accessToken: null });
  });
});
