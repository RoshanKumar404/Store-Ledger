export type OutboxState = 'PENDING' | 'REJECTED' | 'APPLIED';

export interface OutboxRow {
  local_seq: number;
  op_id: string;
  type: string;
  payload: string;
  state: OutboxState;
  attempts: number;
  next_retry_at: number;
  last_error: string | null;
}

export interface OutboxEnqueueInput {
  op_id: string;
  type: string;
  payload: unknown;
}

export interface IOutboxRepository {
  enqueue(op: OutboxEnqueueInput): Promise<number>;
  getPendingOps(limit?: number): Promise<OutboxRow[]>;
  getAllQueueOps(limit?: number): Promise<OutboxRow[]>;
  markApplied(opId: string): Promise<void>;
  markRejected(opId: string, error: string): Promise<void>;
  retryRejected(opId: string): Promise<void>;
  incrementAttempts(opId: string, error: string, nextRetryAt: number): Promise<void>;
  getPendingCount(): Promise<number>;
  deleteByOpId(opId: string): Promise<void>;
}
