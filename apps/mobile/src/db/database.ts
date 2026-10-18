import type { ISqliteDriver } from './drivers/driver.interface';
import { ExpoSqliteDriver } from './drivers/expo-driver';
import { NodeSqliteDriver } from './drivers/node-driver';
import { Migrator } from './migrator';
import { ProductRepository } from './repositories/product.repository';
import { CustomerRepository } from './repositories/customer.repository';
import { SaleRepository } from './repositories/sale.repository';
import { StockRepository } from './repositories/stock.repository';
import { LedgerRepository } from './repositories/ledger.repository';
import { OutboxRepository } from './repositories/outbox.repository';
import { SyncStateRepository } from './repositories/sync-state.repository';

export interface DatabaseOptions {
  driver?: ISqliteDriver;
  databaseName?: string;
  autoMigrate?: boolean;
}

/**
 * AppDatabase
 *
 * Container managing the SQLite driver, schema migrations, and repositories.
 * Follows Dependency Inversion (DIP) and Single Responsibility (SRP).
 */
export class AppDatabase {
  public readonly driver: ISqliteDriver;
  public readonly migrator: Migrator;

  public readonly products: ProductRepository;
  public readonly customers: CustomerRepository;
  public readonly sales: SaleRepository;
  public readonly stock: StockRepository;
  public readonly ledger: LedgerRepository;
  public readonly outbox: OutboxRepository;
  public readonly syncState: SyncStateRepository;

  private isInitialized: boolean = false;

  constructor(driver: ISqliteDriver) {
    this.driver = driver;
    this.migrator = new Migrator(driver);

    // Initialize repositories with the driver
    this.products = new ProductRepository(driver);
    this.customers = new CustomerRepository(driver);
    this.sales = new SaleRepository(driver);
    this.stock = new StockRepository(driver);
    this.ledger = new LedgerRepository(driver);
    this.outbox = new OutboxRepository(driver);
    this.syncState = new SyncStateRepository(driver);
  }

  /**
   * Initialize the database connection and apply any pending migrations
   */
  async init(): Promise<void> {
    if (this.isInitialized) return;
    await this.migrator.migrate();
    this.isInitialized = true;
  }

  /**
   * Execute an atomic callback inside an exclusive transaction
   */
  async withExclusiveTransaction<T>(action: (db: AppDatabase) => Promise<T>): Promise<T> {
    return await this.driver.withExclusiveTransaction(async () => {
      return await action(this);
    });
  }

  /**
   * Close the database connection
   */
  async close(): Promise<void> {
    await this.driver.closeAsync();
    this.isInitialized = false;
  }
}

let defaultDatabaseInstance: AppDatabase | null = null;

/**
 * Factory for production React Native / Expo runtime
 */
export async function getDatabase(databaseName: string = 'kirana_ledger.db'): Promise<AppDatabase> {
  if (!defaultDatabaseInstance) {
    const driver = await ExpoSqliteDriver.create(databaseName);
    defaultDatabaseInstance = new AppDatabase(driver);
    await defaultDatabaseInstance.init();
  }
  return defaultDatabaseInstance;
}

/**
 * Factory for fast, isolated in-memory testing in Node.js
 */
export async function createTestDatabase(): Promise<AppDatabase> {
  const driver = NodeSqliteDriver.createInMemory();
  const db = new AppDatabase(driver);
  await db.init();
  return db;
}
