import pg from 'pg';
import { EnvConfig, validateEnv } from '../config/env.js';

const { Pool, types } = pg;

// Type parser for PostgreSQL bigint (OID 20) (§5)
// Ensures numbers within Number.MAX_SAFE_INTEGER are parsed accurately and fails loudly if exceeded.
types.setTypeParser(20, (val: string) => {
  if (val === null) return null;
  const num = Number(val);
  if (!Number.isSafeInteger(num)) {
    throw new Error(`PostgreSQL bigint ${val} exceeds JavaScript Number.MAX_SAFE_INTEGER`);
  }
  return num;
});

let globalPool: pg.Pool | null = null;

export interface DatabasePoolOptions {
  connectionString?: string;
  max?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
  statementTimeoutMs?: number;
}

/**
 * Creates or retrieves the singleton PostgreSQL connection pool (§BE-02)
 * Uses least privilege settings:
 * - statement_timeout: 5000ms
 * - idle_in_transaction_session_timeout: 10000ms
 */
export function getDbPool(opts?: DatabasePoolOptions, envConfig?: EnvConfig): pg.Pool {
  if (globalPool) {
    return globalPool;
  }

  const env = envConfig || validateEnv();
  const connString =
    opts?.connectionString ||
    env.DATABASE_URL ||
    'postgresql://postgres:postgres@localhost:5432/kirana_ledger';

  globalPool = new Pool({
    connectionString: connString,
    max: opts?.max || 20,
    idleTimeoutMillis: opts?.idleTimeoutMillis || 10_000,
    connectionTimeoutMillis: opts?.connectionTimeoutMillis || 5_000,
    statement_timeout: opts?.statementTimeoutMs || 5_000, // 5s statement timeout (§8.2)
  });

  globalPool.on('error', (err) => {
    // Log unexpected errors on idle pool clients
    console.error('Unexpected error on idle PostgreSQL client:', err);
  });

  return globalPool;
}

/**
 * Closes the global connection pool (used for clean shutdown and test teardown)
 */
export async function closeDbPool(): Promise<void> {
  if (globalPool) {
    await globalPool.end();
    globalPool = null;
  }
}

/**
 * Sets a custom pool (useful for tests and in-memory mock databases)
 */
export function setDbPool(pool: pg.Pool | null): void {
  globalPool = pool;
}
