import {
  PROTOCOL_VERSION,
  PROTOCOL_HEADER,
  SYNC_STATUS,
  PushResponseSchema,
  PullResponseSchema,
  type PushOp,
  type PullChange,
  type Me,
} from '@kirana/shared';

export * from '@kirana/shared';

export interface OutboxOpRecord {
  opId: string;
  type: PushOp['type'];
  payload: unknown;
  attempts: number;
  nextRetryAt: number;
}

export interface SyncStorageAdapter {
  getPendingOps(limit: number): Promise<OutboxOpRecord[]>;
  markApplied(opId: string): Promise<void>;
  markRejected(opId: string, error: string): Promise<void>;
  markRetry(opId: string, error: string, nextRetryAt: number): Promise<void>;
  getCursor(): Promise<number>;
  setCursor(cursor: number): Promise<void>;
  applyPulledChanges(changes: PullChange[]): Promise<void>;
  onMeReceived?(me: Me): Promise<void>;
}

export interface SyncEngineConfig {
  getServerUrl: () => string;
  getAccessToken: () => string | null;
  deviceId: string;
  storage: SyncStorageAdapter;
  fetchImpl?: typeof fetch;
}

export interface SyncConflictNotice {
  opId: string;
  type: string;
  fields: string[];
}

export interface SyncCycleResult {
  pushed: number;
  pulled: number;
  rejected: number;
  ok: boolean;
  upgradeRequired?: boolean;
  conflicts?: SyncConflictNotice[];
  error?: string;
}

class ProtocolUpgradeError extends Error {
  constructor(message = 'App update required (HTTP 426)') {
    super(message);
    this.name = 'ProtocolUpgradeError';
  }
}

/**
 * Bidirectional Offline-First Sync Engine (§FE-13)
 *
 * 1. Pushes pending outbox operations in FIFO order (`POST /sync/push`).
 * 2. Pulls remote server changes by cursor (`GET /sync/pull`).
 * 3. Uses exponential backoff + jitter for transient failures.
 */
export class SyncEngine {
  private isSyncing = false;
  private readonly fetchFn: typeof fetch;

  constructor(private readonly config: SyncEngineConfig) {
    this.fetchFn = config.fetchImpl ?? fetch;
  }

  public get running(): boolean {
    return this.isSyncing;
  }

  public async syncOnce(): Promise<SyncCycleResult> {
    if (this.isSyncing) {
      return { pushed: 0, pulled: 0, rejected: 0, ok: true };
    }

    const token = this.config.getAccessToken();
    if (!token) {
      return { pushed: 0, pulled: 0, rejected: 0, ok: false, error: 'Not authenticated' };
    }

    this.isSyncing = true;
    let pushed = 0;
    let rejected = 0;
    let pulled = 0;
    let conflicts: SyncConflictNotice[] = [];

    try {
      const pushRes = await this.pushPending(token);
      pushed = pushRes.pushed;
      rejected = pushRes.rejected;
      conflicts = pushRes.conflicts;

      pulled = await this.pullChanges(token);

      return {
        pushed,
        pulled,
        rejected,
        ok: true,
        ...(conflicts.length > 0 ? { conflicts } : {}),
      };
    } catch (err) {
      if (err instanceof ProtocolUpgradeError) {
        return { pushed, pulled, rejected, ok: false, upgradeRequired: true, error: err.message };
      }
      const message = err instanceof Error ? err.message : 'Sync failed';
      return { pushed, pulled, rejected, ok: false, error: message };
    } finally {
      this.isSyncing = false;
    }
  }

  private async pushPending(
    token: string,
  ): Promise<{ pushed: number; rejected: number; conflicts: SyncConflictNotice[] }> {
    const now = Date.now();
    const pending = await this.config.storage.getPendingOps(50);
    const ready = pending.filter((op) => op.nextRetryAt <= now);

    if (ready.length === 0) {
      return { pushed: 0, rejected: 0, conflicts: [] };
    }

    const serverUrl = this.config.getServerUrl().replace(/\/+$/, '');
    const opsPayload = ready.map((op) => ({
      opId: op.opId,
      type: op.type,
      payload: typeof op.payload === 'string' ? JSON.parse(op.payload) : op.payload,
    }));

    const res = await this.fetchFn(`${serverUrl}/sync/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        [PROTOCOL_HEADER]: String(PROTOCOL_VERSION),
      },
      body: JSON.stringify({
        deviceId: this.config.deviceId,
        ops: opsPayload,
      }),
    });

    if (!res.ok) {
      if (res.status === 426) {
        throw new ProtocolUpgradeError();
      }
      const delayMs = this.computeBackoffMs(ready[0]?.attempts ?? 0);
      const retryAt = Date.now() + delayMs;
      for (const op of ready) {
        await this.config.storage.markRetry(op.opId, `HTTP ${res.status}`, retryAt);
      }
      throw new Error(`Push failed with status ${res.status}`);
    }

    const json = await res.json();
    const parsed = PushResponseSchema.parse(json);

    let pushed = 0;
    let rejected = 0;
    const conflicts: SyncConflictNotice[] = [];
    const opTypeById = new Map(ready.map((op) => [op.opId, op.type]));

    for (const item of parsed.results) {
      if (item.status === SYNC_STATUS.APPLIED || item.status === SYNC_STATUS.DUPLICATE) {
        await this.config.storage.markApplied(item.opId);
        pushed++;
        if (item.conflicts && item.conflicts.length > 0) {
          conflicts.push({
            opId: item.opId,
            type: opTypeById.get(item.opId) ?? 'PATCH',
            fields: item.conflicts,
          });
        }
      } else {
        await this.config.storage.markRejected(item.opId, item.reason ?? 'REJECTED');
        rejected++;
      }
    }

    return { pushed, rejected, conflicts };
  }

  private async pullChanges(token: string): Promise<number> {
    const serverUrl = this.config.getServerUrl().replace(/\/+$/, '');
    let cursor = await this.config.storage.getCursor();
    let totalPulled = 0;
    let hasMore = true;

    while (hasMore) {
      const res = await this.fetchFn(`${serverUrl}/sync/pull?cursor=${cursor}&limit=100`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          [PROTOCOL_HEADER]: String(PROTOCOL_VERSION),
        },
      });

      if (!res.ok) {
        if (res.status === 426) {
          throw new ProtocolUpgradeError();
        }
        throw new Error(`Pull failed with status ${res.status}`);
      }

      const json = await res.json();
      const parsed = PullResponseSchema.parse(json);

      if (parsed.me && this.config.storage.onMeReceived) {
        await this.config.storage.onMeReceived(parsed.me);
      }

      if (parsed.changes.length > 0) {
        await this.config.storage.applyPulledChanges(parsed.changes);
        totalPulled += parsed.changes.length;
      }

      cursor = parsed.nextCursor;
      await this.config.storage.setCursor(cursor);
      hasMore = parsed.hasMore;
    }

    return totalPulled;
  }

  private computeBackoffMs(attempts: number): number {
    const base = Math.min(30_000, 1_000 * Math.pow(2, attempts));
    const jitter = Math.floor(Math.random() * 500);
    return base + jitter;
  }
}
