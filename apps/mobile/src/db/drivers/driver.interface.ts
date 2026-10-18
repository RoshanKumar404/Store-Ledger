/**
 * SQLite Driver Interface
 *
 * Abstraction layer conforming to Dependency Inversion (DIP) and Liskov Substitution (LSP).
 * Enables seamless switching between Expo SQLite (React Native runtime) and Node.js DatabaseSync (Unit Tests / CI).
 */

export interface QueryResult {
  changes: number;
  lastInsertRowId: number;
}

export interface ISqliteDriver {
  /**
   * Execute raw SQL statements (supports multi-statement DDL and PRAGMAs)
   */
  execAsync(sql: string): Promise<void>;

  /**
   * Execute a single mutating statement (INSERT, UPDATE, DELETE) with bound parameters
   */
  runAsync(sql: string, params?: unknown[]): Promise<QueryResult>;

  /**
   * Execute a query and return all matching rows typed as T
   */
  getAllAsync<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;

  /**
   * Execute a query and return the first matching row or null
   */
  getFirstAsync<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;

  /**
   * Execute an atomic action wrapped in BEGIN EXCLUSIVE ... COMMIT / ROLLBACK.
   * Guarantees single-writer isolation on SQLite WAL mode to prevent concurrency deadlocks.
   */
  withExclusiveTransaction<T>(action: (tx: ISqliteDriver) => Promise<T>): Promise<T>;

  /**
   * Close the underlying database connection
   */
  closeAsync(): Promise<void>;
}
