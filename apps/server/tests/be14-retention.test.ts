import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { IDbExecutor } from '../src/db/query.js';
import { runRetentionCleanup } from '../src/utils/retention.js';

describe('BE-14: Retention Cleanup', () => {
  it('deletes processed_op > 90d and audit_log > 1y in batches and stops when partial batch returned', async () => {
    const nowMs = Date.UTC(2026, 11, 3, 0, 0, 0);
    const processedOps = [
      { id: 'old-1', processed_at: nowMs - 91 * 24 * 60 * 60 * 1000 },
      { id: 'old-2', processed_at: nowMs - 100 * 24 * 60 * 60 * 1000 },
      { id: 'old-3', processed_at: nowMs - 120 * 24 * 60 * 60 * 1000 },
      { id: 'fresh-1', processed_at: nowMs - 10 * 24 * 60 * 60 * 1000 },
    ];
    const auditLogs = [
      { id: 1, at: nowMs - 366 * 24 * 60 * 60 * 1000 },
      { id: 2, at: nowMs - 30 * 24 * 60 * 60 * 1000 },
    ];

    const executor: IDbExecutor = {
      async query(text, params = []) {
        const cutoffMs = (params[0] as Date).getTime();
        const limit = params[1] as number;

        if (text.includes('processed_op')) {
          const toDelete = processedOps.filter((r) => r.processed_at < cutoffMs).slice(0, limit);
          for (const row of toDelete) {
            const idx = processedOps.indexOf(row);
            if (idx >= 0) processedOps.splice(idx, 1);
          }
          return { rows: [], rowCount: toDelete.length } as any;
        }

        if (text.includes('audit_log')) {
          const toDelete = auditLogs.filter((r) => r.at < cutoffMs).slice(0, limit);
          for (const row of toDelete) {
            const idx = auditLogs.indexOf(row);
            if (idx >= 0) auditLogs.splice(idx, 1);
          }
          return { rows: [], rowCount: toDelete.length } as any;
        }

        return { rows: [], rowCount: 0 } as any;
      },
    };

    const res = await runRetentionCleanup(executor, { nowMs, batchSize: 2, maxBatches: 10 });

    assert.equal(res.processedOpsDeleted, 3);
    assert.equal(res.auditLogsDeleted, 1);
    assert.deepEqual(processedOps.map((r) => r.id), ['fresh-1']);
    assert.deepEqual(auditLogs.map((r) => r.id), [2]);
  });

  it('ignores 42501 permission error on audit_log without failing processed_op cleanup', async () => {
    const executor: IDbExecutor = {
      async query(text) {
        if (text.includes('audit_log')) {
          const err: any = new Error('permission denied for table audit_log');
          err.code = '42501';
          throw err;
        }
        return { rows: [], rowCount: 2 } as any;
      },
    };

    const res = await runRetentionCleanup(executor, { batchSize: 10 });
    assert.equal(res.processedOpsDeleted, 2);
    assert.equal(res.auditLogsDeleted, 0);
  });
});
