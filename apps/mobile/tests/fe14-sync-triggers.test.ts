import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from '../src/db/testing';
import { setOutboxEnqueueListener } from '../src/db/repositories/outbox.repository';
import { requestSync, resetSyncScheduler } from '../src/services/sync.service';

describe('FE-14: Sync Triggers & Coalescing', () => {
  beforeEach(() => {
    resetSyncScheduler();
    setOutboxEnqueueListener(null);
  });

  it('collapses overlapping triggers into 1 active run plus 1 re-run', async () => {
    let calls = 0;
    let active = 0;
    let maxConcurrent = 0;

    const runner = async () => {
      calls++;
      active++;
      maxConcurrent = Math.max(maxConcurrent, active);
      await new Promise((r) => setTimeout(r, 25));
      active--;
      return { pushed: 1, pulled: 0, rejected: 0, ok: true };
    };

    const p1 = requestSync('foreground', { runner });
    const p2 = requestSync('timer', { runner });
    const p3 = requestSync('write', { runner });

    await Promise.all([p1, p2, p3]);
    assert.equal(maxConcurrent, 1);
    assert.equal(calls, 2);
  });

  it('debounces rapid local write triggers into a single sync run', async () => {
    let calls = 0;
    const runner = async () => {
      calls++;
      return { pushed: 1, pulled: 0, rejected: 0, ok: true };
    };

    requestSync('write-1', { debounceMs: 40, runner });
    requestSync('write-2', { debounceMs: 40, runner });
    await requestSync('write-3', { debounceMs: 40, runner });

    assert.equal(calls, 1);
  });

  it('fires outbox enqueue listener on local write', async () => {
    const db = await createTestDatabase();
    let fired = 0;
    setOutboxEnqueueListener(() => {
      fired++;
    });

    await db.outbox.enqueue({
      op_id: '44444444-4444-4444-8444-444444444444',
      type: 'PRODUCT_CREATE',
      payload: { id: 'p1' },
    });

    assert.equal(fired, 1);
    setOutboxEnqueueListener(null);
  });
});
