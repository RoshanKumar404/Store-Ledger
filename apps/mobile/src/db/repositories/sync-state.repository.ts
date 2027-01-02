import type { ISqliteDriver } from '../drivers/driver.interface';
import type { ISyncStateRepository } from './interfaces/sync-state.interface';
import { generateUuid } from '../utils/id-generator';

/**
 * SyncStateRepository
 *
 * Manages client synchronization state, cursor pagination tracking,
 * and mutual exclusion sync lease coordination (§6).
 */
export class SyncStateRepository implements ISyncStateRepository {
  constructor(private driver: ISqliteDriver) {}

  async get(key: string): Promise<string | null> {
    const row = await this.driver.getFirstAsync<{ value: string }>(
      `SELECT value FROM sync_state WHERE key = ?;`,
      [key],
    );
    return row?.value ?? null;
  }

  async set(key: string, value: string): Promise<void> {
    await this.driver.runAsync(
      `
      INSERT INTO sync_state (key, value)
      VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value;
      `,
      [key, value],
    );
  }

  async getDeviceId(): Promise<string> {
    const existing = await this.get('device_id');
    if (existing) {
      return existing;
    }
    const newId = generateUuid();
    await this.set('device_id', newId);
    return newId;
  }

  async getDeviceCode(): Promise<string> {
    const code = await this.get('device_code');
    return code && /^D[0-9]{1,2}$/.test(code) ? code : 'D1';
  }

  async setDeviceCode(code: string): Promise<void> {
    if (/^D[0-9]{1,2}$/.test(code)) {
      await this.set('device_code', code);
    }
  }

  async repairCountersFromPulled(): Promise<void> {
    const deviceCode = await this.getDeviceCode();
    const prefix = `${deviceCode}-`;
    const custPrefix = `${deviceCode}-C`;

    const sales = await this.driver
      .getAllAsync<{ bill_no: string }>(`SELECT bill_no FROM sale WHERE bill_no LIKE ?;`, [`${prefix}%`])
      .catch(() => []);
    let maxBill = 0;
    for (const row of sales) {
      const numStr = row.bill_no.split('-').pop() ?? '';
      if (/^[0-9]+$/.test(numStr)) {
        const n = parseInt(numStr, 10);
        if (n > maxBill) maxBill = n;
      }
    }
    const curBillSeq = parseInt((await this.get('bill_seq')) ?? '0', 10) || 0;
    if (maxBill > curBillSeq) {
      await this.set('bill_seq', String(maxBill));
    }

    const custs = await this.driver
      .getAllAsync<{ customer_no: string }>(
        `SELECT customer_no FROM customer WHERE customer_no LIKE ?;`,
        [`${custPrefix}%`],
      )
      .catch(() => []);
    let maxCust = 0;
    for (const row of custs) {
      const numStr = row.customer_no.slice(custPrefix.length);
      if (/^[0-9]+$/.test(numStr)) {
        const n = parseInt(numStr, 10);
        if (n > maxCust) maxCust = n;
      }
    }
    const curCustSeq = parseInt((await this.get('customer_seq')) ?? '0', 10) || 0;
    if (maxCust > curCustSeq) {
      await this.set('customer_seq', String(maxCust));
    }
  }

  async getCursor(): Promise<number> {
    const value = await this.get('cursor');
    if (!value) return 0;
    const parsed = parseInt(value, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  async setCursor(cursor: number): Promise<void> {
    await this.set('cursor', String(cursor));
  }

  async tryAcquireLease(token: string, durationMs: number = 30_000): Promise<boolean> {
    const now = Date.now();
    const expiresAt = now + durationMs;

    return await this.driver.withExclusiveTransaction(async (tx) => {
      const leaseExpiryRow = await tx.getFirstAsync<{ value: string }>(
        `SELECT value FROM sync_state WHERE key = 'sync_lease_expires_at';`,
      );

      const currentExpiry = leaseExpiryRow ? parseInt(leaseExpiryRow.value, 10) : 0;

      // If active lease held by another worker, reject acquisition
      if (currentExpiry > now) {
        const leaseTokenRow = await tx.getFirstAsync<{ value: string }>(
          `SELECT value FROM sync_state WHERE key = 'sync_lease_token';`,
        );
        if (leaseTokenRow?.value !== token) {
          return false;
        }
      }

      // Claim lease
      await tx.runAsync(
        `INSERT INTO sync_state (key, value) VALUES ('sync_lease_token', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value;`,
        [token],
      );
      await tx.runAsync(
        `INSERT INTO sync_state (key, value) VALUES ('sync_lease_expires_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value;`,
        [String(expiresAt)],
      );

      return true;
    });
  }

  async releaseLease(token: string): Promise<void> {
    await this.driver.withExclusiveTransaction(async (tx) => {
      const currentTokenRow = await tx.getFirstAsync<{ value: string }>(
        `SELECT value FROM sync_state WHERE key = 'sync_lease_token';`,
      );

      if (currentTokenRow?.value === token) {
        await tx.runAsync(
          `DELETE FROM sync_state WHERE key IN ('sync_lease_token', 'sync_lease_expires_at');`,
        );
      }
    });
  }
}
