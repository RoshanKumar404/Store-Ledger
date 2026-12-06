import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool, PoolClient } from 'pg';
import { getDbPool } from './pool.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface MigrationFile {
  version: number;
  name: string;
  filePath: string;
  sql: string;
}

/**
 * PostgreSQL Database Migrator (§BE-02)
 *
 * Discovers and applies numbered SQL migration files from the migrations directory.
 * Executes migrations inside transactions and tracks applied versions in `schema_migrations`.
 * Idempotent: can be safely executed multiple times.
 */
export class DatabaseMigrator {
  private pool: Pool;
  private migrationsDir: string;

  constructor(pool?: Pool, migrationsDir?: string) {
    this.pool = pool || getDbPool();
    const defaultDir = path.resolve(__dirname, '../migrations');
    const srcFallbackDir = path.resolve(__dirname, '../../src/migrations');
    this.migrationsDir =
      migrationsDir || (fs.existsSync(defaultDir) ? defaultDir : srcFallbackDir);
  }

  /**
   * Discovers and parses all .sql migration files in ascending order
   */
  public loadMigrationFiles(): MigrationFile[] {
    if (!fs.existsSync(this.migrationsDir)) {
      return [];
    }

    const files = fs
      .readdirSync(this.migrationsDir)
      .filter((file) => file.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));

    return files.map((file) => {
      const match = file.match(/^(\d+)_(.+)\.sql$/);
      if (!match || !match[1] || !match[2]) {
        throw new Error(
          `Invalid migration filename format: "${file}". Expected format: 001_name.sql`,
        );
      }
      const version = parseInt(match[1], 10);
      const name: string = match[2];
      const filePath = path.join(this.migrationsDir, file);
      const sql = fs.readFileSync(filePath, 'utf-8');

      return { version, name, filePath, sql };
    });
  }

  /**
   * Initializes the schema_migrations table if not exists
   */
  public async initMigrationTable(client: PoolClient): Promise<void> {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version integer PRIMARY KEY,
        name text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      );
    `);
  }

  /**
   * Gets list of already applied migration versions
   */
  public async getAppliedVersions(client: PoolClient): Promise<Set<number>> {
    await this.initMigrationTable(client);
    const res = await client.query<{ version: number }>(
      'SELECT version FROM schema_migrations ORDER BY version ASC',
    );
    return new Set(res.rows.map((r) => r.version));
  }

  /**
   * Runs all pending migrations
   */
  public async runPendingMigrations(): Promise<{ applied: number[]; currentVersion: number }> {
    const client = await this.pool.connect();
    const appliedVersions: number[] = [];

    try {
      const alreadyApplied = await this.getAppliedVersions(client);
      const migrations = this.loadMigrationFiles();

      for (const migration of migrations) {
        if (!alreadyApplied.has(migration.version)) {
          // Execute migration inside a single transaction
          await client.query('BEGIN');
          try {
            await client.query(migration.sql);
            await client.query(
              'INSERT INTO schema_migrations (version, name, applied_at) VALUES ($1, $2, now())',
              [migration.version, migration.name],
            );
            await client.query('COMMIT');
            appliedVersions.push(migration.version);
          } catch (err) {
            await client.query('ROLLBACK');
            throw new Error(
              `Migration ${migration.version}_${migration.name} failed: ${(err as Error).message}`,
            );
          }
        }
      }

      const res = await client.query<{ max_version: number | null }>(
        'SELECT MAX(version) as max_version FROM schema_migrations',
      );
      const currentVersion = res.rows[0]?.max_version || 0;

      return {
        applied: appliedVersions,
        currentVersion,
      };
    } finally {
      client.release();
    }
  }
}
