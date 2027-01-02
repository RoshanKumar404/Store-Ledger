import { SyncEngine, type SyncCycleResult } from '@kirana/sync-core';
import type { PushOp } from '@kirana/shared';
import { getDatabase } from '../db';
import { useSessionStore } from '../store/session.store';
import { authenticatedFetch } from '../api/auth.api';
import { normalizeExpenseCategoryForSync } from '../db/repositories/expense.repository';

let activeEngine: SyncEngine | null = null;
const syncListeners = new Set<() => void>();

export interface SyncRunLog {
  at: number;
  ok: boolean;
  pushed: number;
  pulled: number;
  rejected: number;
  error?: string;
}

const MAX_SYNC_RUN_LOGS = 50;
const recentSyncRuns: SyncRunLog[] = [];

export function recordSyncRun(entry: SyncRunLog): void {
  recentSyncRuns.unshift(entry);
  if (recentSyncRuns.length > MAX_SYNC_RUN_LOGS) {
    recentSyncRuns.length = MAX_SYNC_RUN_LOGS;
  }
}

export function getRecentSyncRuns(): SyncRunLog[] {
  return [...recentSyncRuns];
}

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
        return rows.map((row) => {
          let payload = row.payload as any;
          if (row.type === 'EXPENSE_CREATE' && payload && typeof payload === 'object') {
            payload = {
              ...payload,
              category: normalizeExpenseCategoryForSync(String(payload.category ?? 'OTHER')),
            };
          }
          if (row.type === 'SALE_REVIEW' && Array.isArray(payload?.sale_ids) && payload.sale_ids.length > 0) {
            payload = {
              id: row.op_id,
              sale_id: payload.sale_ids[0],
              decision: payload.decision ?? 'VERIFIED',
              note: payload.note ?? null,
              reviewed_at: payload.reviewed_at ?? Date.now(),
            };
          }
          return {
            opId: row.op_id,
            type: row.type as PushOp['type'],
            payload,
            attempts: row.attempts,
            nextRetryAt: row.next_retry_at,
          };
        });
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

export function formatSyncReason(reason: string | null, payload?: any): string {
  switch (reason) {
    case 'BILL_NO_TAKEN': {
      const billNo = payload?.sale?.bill_no || payload?.bill_no;
      return billNo
        ? `Needs attention: Bill ${billNo} number already used on server`
        : 'Needs attention: Bill number already used on server';
    }
    case 'CUSTOMER_NO_TAKEN': {
      const custNo = payload?.customer_no;
      return custNo
        ? `Needs attention: Customer ${custNo} code already used on server`
        : 'Needs attention: Customer code already used on server';
    }
    case 'FORBIDDEN':
      return 'Not allowed for your role';
    case 'INVALID_TRANSITION':
      return 'Action no longer valid (already reviewed or voided)';
    case 'NOT_FOUND_IN_SHOP':
      return 'Record not found in shop on server';
    case 'TOTAL_MISMATCH':
      return 'Bill total mismatch — verify or discard';
    case 'OP_ID_REUSE':
      return 'Duplicate operation ID conflict';
    case 'ACCOUNT_DISABLED':
      return 'Account disabled by shop owner';
    case 'VALIDATION':
    case 'CONSTRAINT':
      return 'Invalid or conflicting data';
    default:
      return reason || 'Sync rejected by server';
  }
}

/**
 * Triggers a single bidirectional sync cycle and updates Zustand sync state.
 */
export async function runSyncCycle(): Promise<SyncCycleResult> {
  const store = useSessionStore.getState();
  if (store.upgradeRequired) {
    return {
      pushed: 0,
      pulled: 0,
      rejected: 0,
      ok: false,
      upgradeRequired: true,
      error: 'Protocol upgrade required',
    };
  }
  if (!store.isAuthenticated || !store.accessToken) {
    return { pushed: 0, pulled: 0, rejected: 0, ok: false, error: 'Not authenticated' };
  }

  const db = await getDatabase();
  const pendingBefore = await db.outbox.getPendingCount();
  store.setSyncStatus('SYNCING', pendingBefore);

  const engine = await getOrCreateEngine();
  const result = await engine.syncOnce();
  const pendingAfter = await db.outbox.getPendingCount();

  recordSyncRun({
    at: Date.now(),
    ok: result.ok,
    pushed: result.pushed,
    pulled: result.pulled,
    rejected: result.rejected,
    error: result.error,
  });

  if (result.upgradeRequired) {
    store.setUpgradeRequired(true);
    store.setSyncStatus('NEEDS_ATTENTION', pendingAfter);
    return result;
  }

  if (result.ok) {
    store.setOnlineStatus(true);
    if (result.conflicts && result.conflicts.length > 0) {
      const now = Date.now();
      store.addConflictNotices(
        result.conflicts.map((c) => ({ ...c, at: now })),
      );
    }
    store.setSyncStatus(
      result.rejected > 0 ? 'NEEDS_ATTENTION' : pendingAfter > 0 ? 'WAITING' : 'ALL_SAVED',
      pendingAfter,
    );
    if (result.pushed > 0 || result.pulled > 0) {
      if (store.user?.role === 'OWNER') {
        db.analytics.rebuildDirtyDays().catch(() => {});
      }
      notifySyncListeners();
    }
  } else {
    const authFailed =
      useSessionStore.getState().sessionExpired || Boolean(result.error?.includes('401'));
    store.setSyncStatus(
      authFailed ? 'NEEDS_ATTENTION' : pendingAfter > 0 ? 'WAITING' : 'OFFLINE',
      pendingAfter,
    );
  }

  return result;
}

let inFlightSync: Promise<SyncCycleResult> | null = null;
let rerunPending = false;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Single entry point for all sync triggers (§FE-14).
 * Collapses overlapping triggers to one active run plus at most one re-run.
 * shortcut: uses AppState + 5m timer + 2s write debounce; add NetInfo/expo-background-fetch if native rebuild is scheduled.
 */
export function requestSync(
  _reason: string,
  options: { debounceMs?: number; runner?: () => Promise<SyncCycleResult> } = {},
): Promise<SyncCycleResult> {
  const runner = options.runner ?? runSyncCycle;
  const debounceMs = options.debounceMs ?? 0;

  if (debounceMs > 0) {
    if (debounceTimer) clearTimeout(debounceTimer);
    return new Promise((resolve) => {
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        requestSync(_reason, { runner }).then(resolve);
      }, debounceMs);
    });
  }

  if (inFlightSync) {
    rerunPending = true;
    return inFlightSync;
  }

  inFlightSync = (async () => {
    let lastResult = await runner();
    while (rerunPending) {
      rerunPending = false;
      lastResult = await runner();
    }
    return lastResult;
  })().finally(() => {
    inFlightSync = null;
  });

  return inFlightSync;
}

export function resetSyncScheduler(): void {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = null;
  rerunPending = false;
  inFlightSync = null;
}
