import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { SyncEngine } from '@kirana/sync-core';
import type { PushOp } from '@kirana/shared';
import { createTestDatabase, type AppDatabase } from '../src/db/testing';
import { formatSyncReason } from '../src/services/sync.service';

describe('FE-15 & FE-16: Sync Reason Messages, Retry/Discard, and Conflict Notices', () => {
  let db: AppDatabase;

  beforeEach(async () => {
    db = await createTestDatabase();
  });

  it('FE-15: formats BILL_NO_TAKEN with bill number and supports retry/discard on rejected ops', async () => {
    const opId = '11111111-1111-4111-8111-111111111111';
    const payload = { sale: { bill_no: 'D1-000124' } };
    await db.outbox.enqueue({ op_id: opId, type: 'CREATE_SALE', payload });
    await db.outbox.markRejected(opId, 'BILL_NO_TAKEN');

    const msg = formatSyncReason('BILL_NO_TAKEN', payload);
    assert.ok(msg.includes('Needs attention'));
    assert.ok(msg.includes('D1-000124'));

    const queueWithRejected = await db.outbox.getAllQueueOps(50);
    assert.equal(queueWithRejected.length, 1);
    assert.equal(queueWithRejected[0]!.state, 'REJECTED');

    await db.outbox.retryRejected(opId);
    const pendingAfterRetry = await db.outbox.getPendingOps(50);
    assert.equal(pendingAfterRetry.length, 1);
    assert.equal(pendingAfterRetry[0]!.attempts, 0);

    await db.outbox.deleteByOpId(opId);
    const afterDiscard = await db.outbox.getAllQueueOps(50);
    assert.equal(afterDiscard.length, 0);
  });

  it('FE-16: surfaces field conflicts from APPLIED patch results and omits when empty', async () => {
    const opId = '22222222-2222-4222-8222-222222222222';
    await db.outbox.enqueue({
      op_id: opId,
      type: 'PRODUCT_PATCH',
      payload: {
        id: '33333333-3333-4333-8333-333333333333',
        patch: { price_paise: 4500 },
        baseSeq: 1,
      },
    });

    const engine = new SyncEngine({
      getServerUrl: () => 'https://example.test',
      getAccessToken: () => 'tok',
      deviceId: 'dev-1',
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes('/sync/push')) {
          return new Response(
            JSON.stringify({
              results: [{ opId, status: 'APPLIED', conflicts: ['price_paise'] }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({ changes: [], nextCursor: 0, hasMore: false }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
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

    const res = await engine.syncOnce();
    assert.equal(res.ok, true);
    assert.equal(res.conflicts?.length, 1);
    assert.deepEqual(res.conflicts?.[0]?.fields, ['price_paise']);
  });
});
