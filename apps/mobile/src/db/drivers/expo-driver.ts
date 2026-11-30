import * as SQLite from 'expo-sqlite';
import type { SQLiteDatabase, SQLiteBindValue } from 'expo-sqlite';
import type { ISqliteDriver, QueryResult } from './driver.interface';

/**
 * ExpoSqliteDriver
 *
 * Concrete implementation of ISqliteDriver using modern expo-sqlite (SDK 52+).
 * Runs on Android and iOS devices and emulators.
 */
export class ExpoSqliteDriver implements ISqliteDriver {
  private db: SQLiteDatabase;

  constructor(db: SQLiteDatabase) {
    this.db = db;
  }

  static async create(databaseName: string = 'kirana_ledger.db'): Promise<ExpoSqliteDriver> {
    const openFn = SQLite.openDatabaseAsync ?? (SQLite as any).default?.openDatabaseAsync;
    if (typeof openFn !== 'function') {
      throw new Error(
        `expo-sqlite openDatabaseAsync is not available. Native keys: ${Object.keys(SQLite).join(', ')}`,
      );
    }
    const db = await openFn(databaseName);
    return new ExpoSqliteDriver(db);
  }

  async execAsync(sql: string): Promise<void> {
    await this.db.execAsync(sql);
  }

  async runAsync(sql: string, params: unknown[] = []): Promise<QueryResult> {
    const result = await this.db.runAsync(sql, ...(params as SQLiteBindValue[]));
    return {
      changes: result.changes,
      lastInsertRowId: result.lastInsertRowId,
    };
  }

  async getAllAsync<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    return await this.db.getAllAsync<T>(sql, ...(params as SQLiteBindValue[]));
  }

  async getFirstAsync<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T | null> {
    const result = await this.db.getFirstAsync<T>(sql, ...(params as SQLiteBindValue[]));
    return result ?? null;
  }

  async withExclusiveTransaction<T>(action: (tx: ISqliteDriver) => Promise<T>): Promise<T> {
    if (typeof (this.db as any).withExclusiveTransactionAsync === 'function') {
      let outcome: T;
      await (this.db as any).withExclusiveTransactionAsync(async (txn: SQLiteDatabase) => {
        const txDriver = new ExpoSqliteDriver(txn);
        outcome = await action(txDriver);
      });
      return outcome!;
    }

    if (typeof (this.db as any).withTransactionAsync === 'function') {
      let outcome: T;
      await (this.db as any).withTransactionAsync(async () => {
        outcome = await action(this);
      });
      return outcome!;
    }

    await this.db.execAsync('BEGIN EXCLUSIVE;');
    try {
      const outcome = await action(this);
      await this.db.execAsync('COMMIT;');
      return outcome;
    } catch (error) {
      try {
        await this.db.execAsync('ROLLBACK;');
      } catch {
        // Rollback failure is ignored if transaction was already aborted
      }
      throw error;
    }
  }

  async closeAsync(): Promise<void> {
    await this.db.closeAsync();
  }
}
