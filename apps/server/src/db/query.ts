import type { QueryResult, QueryResultRow, PoolClient } from 'pg';
import { getDbPool } from './pool.js';

export interface IDbExecutor {
  query<T extends QueryResultRow = any>(text: string, params?: any[]): Promise<QueryResult<T>>;
}

/**
 * Safe SQL Execution Helper (§BE-07)
 * Executes strictly parameterized queries ($1, $2, etc.) against the connection pool.
 * No string interpolation or concatenation allowed.
 */
export async function query<T extends QueryResultRow = any>(
  text: string,
  params: any[] = [],
): Promise<QueryResult<T>> {
  const pool = getDbPool();
  return pool.query<T>(text, params);
}

/**
 * Transaction Execution Helper (§BE-02, §BE-04)
 * Executes a callback within a managed PostgreSQL transaction with automatic COMMIT and ROLLBACK.
 */
export async function withTransaction<T>(callback: (client: PoolClient) => Promise<T>): Promise<T> {
  const pool = getDbPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignored if transaction has already committed or closed
    }
    throw err;
  } finally {
    client.release();
  }
}
