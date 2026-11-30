import { SyncEngine, type SyncCycleResult } from '@kirana/sync-core';
import type { PushOp } from '@kirana/shared';
import { getDatabase } from '../db';
import { useSessionStore } from '../store/session.store';
import { authenticatedFetch } from '../api/auth.api';

let activeEngine: SyncEngine | null = null;
const syncListeners = new Set<() => void>();

export function resetSyncEngine(): void {
  activeEngine = null;
}

export function subscribeToSyncUpdates(listener: () => void): () => void {
  syncListeners.add(listener);
  return () => {
    syncListeners.delete(listener);
  };
}

function notifySyncListeners(): void {
  for (const listener of syncListeners) {
    try {
      listener();
    } catch {
      // Ignore individual subscriber errors
    }
  }
}

async function getOrCreateEngine(): Promise<SyncEngine> {
  if (activeEngine) return activeEngine;

  const db = await getDatabase();
  const deviceId = await db.syncState.getDeviceId();

  activeEngine = new SyncEngine({
    getServerUrl: () => useSessionStore.getState().serverUrl,
    getAccessToken: () => useSessionStore.getState().accessToken,
    deviceId,
    fetchImpl: (input, init) => authenticatedFetch(String(input), init),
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
      onMeReceived: async (me) => {
        const store = useSessionStore.getState();
        const currentVersion = store.user?.version ?? 0;
        const currentPerms = (store.user?.permissions ?? {}) as Record<string, any>;
        const newPerms = (me.permissions ?? {}) as Record<string, any>;

        if (me.version > currentVersion) {
          // Detect visibility revocations (§6.4)
          const stockViewRevoked = !!(currentPerms.stock_view && !newPerms.stock_view);
          const priceViewRevoked = !!(currentPerms.price_view && !newPerms.price_view);
          const creditRevoked = !!(currentPerms.sell_credit && !newPerms.sell_credit);

          // 1. Apply new flags immediately so screens redraw reactively
          store.updateUser({
            role: me.role,
            permissions: me.permissions,
            active: me.active,
            version: me.version,
          });

          // 2. If visibility was removed and outbox is empty, wipe affected tables & reset cursor
          if (stockViewRevoked || priceViewRevoked || creditRevoked) {
            const pendingCount = await db.outbox.getPendingCount();
            if (pendingCount === 0) {
              await db.handleVisibilityRevocation({
                stockViewRevoked,
                priceViewRevoked,
                creditRevoked,
              });
            }
          }
        }
      },
    },
  });

  return activeEngine;
}

/**
 * Triggers a single bidirectional sync cycle and updates Zustand sync state.
 */
export async function runSyncCycle(): Promise<SyncCycleResult> {
  const store = useSessionStore.getState();
  if (!store.isAuthenticated || !store.accessToken) {
    return { pushed: 0, pulled: 0, rejected: 0, ok: false, error: 'Not authenticated' };
  }

  const db = await getDatabase();
  const pendingBefore = await db.outbox.getPendingCount();
  store.setSyncStatus('SYNCING', pendingBefore);

  const engine = await getOrCreateEngine();
  const result = await engine.syncOnce();
  const pendingAfter = await db.outbox.getPendingCount();

  if (result.ok) {
    store.setOnlineStatus(true);
    store.setSyncStatus(
      result.rejected > 0 ? 'NEEDS_ATTENTION' : pendingAfter > 0 ? 'WAITING' : 'ALL_SAVED',
      pendingAfter,
    );
    if (result.pushed > 0 || result.pulled > 0) {
      notifySyncListeners();
    }
  } else {
    store.setSyncStatus(pendingAfter > 0 ? 'WAITING' : 'OFFLINE', pendingAfter);
  }

  return result;
}
