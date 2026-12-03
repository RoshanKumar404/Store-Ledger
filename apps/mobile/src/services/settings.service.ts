import { AppDatabase } from '../db';
import type { OutboxRow } from '../db/repositories/interfaces/outbox.interface';
import { deleteAccount, logout as apiLogout } from '../api/auth.api';
import { useSessionStore } from '../store/session.store';
import { clearAuthSession } from '../security/secure-store';

export interface SyncHealthReport {
  deviceId: string;
  cursor: number;
  pendingCount: number;
  pendingOps: OutboxRow[];
  serverUrl: string;
  productNames: Record<string, { name: string; unit: string }>;
  customerNames: Record<string, string>;
}

export interface LogoutValidationResult {
  allowed: boolean;
  pendingCount: number;
  reason?: string;
}

/**
 * SettingsService (§FE-11)
 *
 * Implements SOLID business logic for:
 * 1. Outbox-aware safe sign out (blocks logout when pending transactions exist)
 * 2. GDPR / Play Store compliant account deletion (remote purge + local atomic database wipe)
 * 3. Diagnostic Sync Health inspection (5-tap developer / technician console)
 */
export class SettingsService {
  constructor(private db: AppDatabase) {}

  /**
   * Evaluates if logout is safe (§FE-11).
   * Strictly blocks logout when unsynced outbox transactions are pending.
   */
  async validateLogout(): Promise<LogoutValidationResult> {
    const pendingCount = await this.db.outbox.getPendingCount();

    if (pendingCount > 0) {
      return {
        allowed: false,
        pendingCount,
        reason: `Cannot sign out: ${pendingCount} unsynced operations pending in outbox. Please sync before signing out.`,
      };
    }

    return {
      allowed: true,
      pendingCount: 0,
    };
  }

  /**
   * Executes safe sign out.
   * Throws an Error if unsynced operations remain.
   */
  async executeSafeLogout(): Promise<void> {
    const validation = await this.validateLogout();
    if (!validation.allowed) {
      throw new Error(validation.reason);
    }

    await apiLogout();
  }

  /**
   * Deletes shop account on backend and executes full local database wipe (§FE-11 / §BE-06).
   * Permanently clears all local SQLite tables, credentials, and session state.
   */
  async deleteAccountAndWipeAll(password: string): Promise<void> {
    // 1. Remote account deletion via authenticated API
    await deleteAccount(password);

    // 2. Local atomic wipe across all 10 SQLite tables
    await this.db.wipeAllData();

    // 3. Purge cryptographic tokens and credentials from SecureStore
    await clearAuthSession();

    // 4. Reset in-memory Zustand session store
    useSessionStore.getState().clearSession();
  }

  /**
   * Inspects local sync engine health for the hidden 5-tap diagnostic view.
   */
  async getSyncHealthReport(): Promise<SyncHealthReport> {
    const [deviceId, cursor, pendingCount, pendingOps, products, customers] = await Promise.all([
      this.db.syncState.getDeviceId(),
      this.db.syncState.getCursor(),
      this.db.outbox.getPendingCount(),
      this.db.outbox.getAllQueueOps(50),
      this.db.products.findAllWithStock().catch(() => []),
      this.db.customers.findAllWithBalance().catch(() => []),
    ]);

    const productNames: Record<string, { name: string; unit: string }> = {};
    for (const p of products) {
      productNames[p.id] = { name: p.name, unit: p.unit };
    }
    const customerNames: Record<string, string> = {};
    for (const c of customers) {
      customerNames[c.id] = c.name;
    }

    const serverUrl = useSessionStore.getState().serverUrl;

    return {
      deviceId,
      cursor,
      pendingCount,
      pendingOps,
      serverUrl,
      productNames,
      customerNames,
    };
  }
}
