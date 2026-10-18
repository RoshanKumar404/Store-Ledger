import type { IMigration } from './migration.interface';
import type { ISqliteDriver } from '../drivers/driver.interface';

/**
 * 001_initial_schema: Core offline-first client database schema
 *
 * Implements the relational model defined in Spec §3 & §4:
 * - Flat relational tables without runtime foreign key enforcement (prevents split-batch sync crashes)
 * - WAL mode and normal synchronous durability
 * - Outbox queue table for bidirectional sync
 * - Immutable stock movements and ledger entries for event-sourced sums
 */
export const migration001: IMigration = {
  version: 1,
  name: 'initial_client_schema',
  async up(driver: ISqliteDriver): Promise<void> {
    // 1. Durability and WAL performance tuning
    await driver.execAsync(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
    `);

    // 2. Master Data: Products & Customers
    await driver.execAsync(`
      CREATE TABLE IF NOT EXISTS product (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        unit TEXT NOT NULL,
        price_paise INTEGER NOT NULL CHECK (price_paise >= 0),
        low_stock_milli INTEGER NOT NULL DEFAULT 0,
        barcode TEXT,
        deleted_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS customer (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        phone TEXT,
        deleted_at INTEGER
      );
    `);

    // 3. Transactions: Sales & Line Items
    await driver.execAsync(`
      CREATE TABLE IF NOT EXISTS sale (
        id TEXT PRIMARY KEY,
        customer_id TEXT,
        created_by TEXT NOT NULL,
        total_paise INTEGER NOT NULL CHECK (total_paise >= 0),
        payment TEXT NOT NULL,
        sold_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sale_item (
        id TEXT PRIMARY KEY,
        sale_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
        unit_price_paise INTEGER NOT NULL,
        line_total_paise INTEGER NOT NULL
      );
    `);

    // 4. Immutable Event Streams: Stock Movements & Ledger Entries
    await driver.execAsync(`
      CREATE TABLE IF NOT EXISTS stock_movement (
        id TEXT PRIMARY KEY,
        product_id TEXT NOT NULL,
        created_by TEXT NOT NULL,
        delta_milli INTEGER NOT NULL CHECK (delta_milli <> 0),
        reason TEXT NOT NULL,
        ref_id TEXT,
        at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ledger_entry (
        id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL,
        created_by TEXT NOT NULL,
        delta_paise INTEGER NOT NULL CHECK (delta_paise <> 0),
        reason TEXT NOT NULL,
        ref_id TEXT,
        at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS movement_review (
        movement_id TEXT PRIMARY KEY,
        decision TEXT NOT NULL,
        reviewed_by TEXT NOT NULL,
        reviewed_at INTEGER NOT NULL,
        note TEXT
      );
    `);

    // 5. Outbox Queue & Sync State Engine
    await driver.execAsync(`
      CREATE TABLE IF NOT EXISTS outbox (
        local_seq INTEGER PRIMARY KEY AUTOINCREMENT,
        op_id TEXT NOT NULL UNIQUE,
        type TEXT NOT NULL,
        payload TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'PENDING',
        attempts INTEGER NOT NULL DEFAULT 0,
        next_retry_at INTEGER NOT NULL DEFAULT 0,
        last_error TEXT
      );

      CREATE TABLE IF NOT EXISTS sync_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sync_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        started_at INTEGER,
        duration_ms INTEGER,
        pushed INTEGER,
        pulled INTEGER,
        bytes INTEGER,
        error TEXT
      );
    `);

    // 6. Fast Query & Index Optimizations
    await driver.execAsync(`
      CREATE INDEX IF NOT EXISTS ix_sm_product ON stock_movement(product_id);
      CREATE INDEX IF NOT EXISTS ix_le_customer ON ledger_entry(customer_id);
      CREATE INDEX IF NOT EXISTS ix_si_sale ON sale_item(sale_id);
      CREATE INDEX IF NOT EXISTS ix_sale_time ON sale(sold_at);
      CREATE INDEX IF NOT EXISTS ix_outbox_state ON outbox(state, next_retry_at);
    `);
  },
};
