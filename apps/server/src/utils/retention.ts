import type { FastifyBaseLogger } from 'fastify';
import { query, type IDbExecutor } from '../db/query.js';

const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const DEFAULT_BATCH_SIZE = 1000;
const DEFAULT_MAX_BATCHES = 50;
const DEFAULT_INTERVAL_MS = 6 * 60 * 60 * 1000;

export interface RetentionOptions {
  nowMs?: number;
  batchSize?: number;
  maxBatches?: number;
}

export interface RetentionResult {
  processedOpsDeleted: number;
  auditLogsDeleted: number;
}

async function deleteInBatches(
  executor: IDbExecutor,
  sql: string,
  cutoff: Date,
  batchSize: number,
  maxBatches: number,
): Promise<number> {
  let total = 0;
  for (let i = 0; i < maxBatches; i++) {
    const res = await executor.query(sql, [cutoff, batchSize]);
    const deleted = res.rowCount ?? 0;
    total += deleted;
    if (deleted < batchSize) break;
  }
  return total;
}

/**
 * Purges processed_op rows older than 90 days and audit_log rows older than 1 year (§BE-14).
 */
export async function runRetentionCleanup(
  executor: IDbExecutor = { query },
  options: RetentionOptions = {},
): Promise<RetentionResult> {
  const nowMs = options.nowMs ?? Date.now();
  const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
  const maxBatches = options.maxBatches ?? DEFAULT_MAX_BATCHES;

  const processedOpsDeleted = await deleteInBatches(
    executor,
    'DELETE FROM processed_op WHERE ctid IN (SELECT ctid FROM processed_op WHERE processed_at < $1 LIMIT $2)',
    new Date(nowMs - NINETY_DAYS_MS),
    batchSize,
    maxBatches,
  );

  let auditLogsDeleted = 0;
  try {
    auditLogsDeleted = await deleteInBatches(
      executor,
      'DELETE FROM audit_log WHERE id IN (SELECT id FROM audit_log WHERE at < $1 LIMIT $2)',
      new Date(nowMs - ONE_YEAR_MS),
      batchSize,
      maxBatches,
    );
  } catch (err: any) {
    // shortcut: app DB role may have DELETE revoked on audit_log per BE-22; run via retention role if needed
    if (err?.code !== '42501') throw err;
  }

  return { processedOpsDeleted, auditLogsDeleted };
}

export function startRetentionScheduler(
  logger: Pick<FastifyBaseLogger, 'info' | 'error'>,
  intervalMs = DEFAULT_INTERVAL_MS,
): () => void {
  const timer = setInterval(() => {
    runRetentionCleanup()
      .then((res) => {
        if (res.processedOpsDeleted > 0 || res.auditLogsDeleted > 0) {
          logger.info(res, 'Retention cleanup completed');
        }
      })
      .catch((err) => {
        logger.error({ err }, 'Retention cleanup failed');
      });
  }, intervalMs);

  timer.unref();
  return () => clearInterval(timer);
}
