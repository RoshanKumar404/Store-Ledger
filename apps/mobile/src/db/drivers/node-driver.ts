import type { ISqliteDriver, QueryResult } from './driver.interface';

/**
 * NodeSqliteDriver
 *
 * Concrete implementation of ISqliteDriver using Node.js built-in DatabaseSync (Node 22+).
 * Used for fast, headless, and deterministic unit tests and CI runners without Android emulators.
 */
export class NodeSqliteDriver implements ISqliteDriver {
  private db: any;

  constructor(filePath: string = ':memory:') {
    // Dynamically load node:sqlite using variable so Metro bundler does not flag it in mobile runtime
    const nodeSqliteMod = 'node:sqlite';
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseSync } = require(nodeSqliteMod);
    this.db = new DatabaseSync(filePath);
  }

  static createInMemory(): NodeSqliteDriver {
    return new NodeSqliteDriver(':memory:');
  }

  async execAsync(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async runAsync(sql: string, params: unknown[] = []): Promise<QueryResult> {
    const stmt = this.db.prepare(sql);
    const result = stmt.run(...(params as any[]));
    return {
      changes: Number(result.changes),
      lastInsertRowId: Number(result.lastInsertRowid),
    };
  }

  async getAllAsync<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    const stmt = this.db.prepare(sql);
    const rows = stmt.all(...(params as any[]));
    return rows as T[];
  }

  async getFirstAsync<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T | null> {
    const stmt = this.db.prepare(sql);
    const row = stmt.get(...(params as any[]));
    return (row as T) ?? null;
  }

  async withExclusiveTransaction<T>(action: (tx: ISqliteDriver) => Promise<T>): Promise<T> {
    this.db.exec('BEGIN EXCLUSIVE;');
    try {
      const outcome = await action(this);
      this.db.exec('COMMIT;');
      return outcome;
    } catch (error) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // Rollback failure is ignored if transaction was already aborted
      }
      throw error;
    }
  }

  async closeAsync(): Promise<void> {
    this.db.close();
  }
}
