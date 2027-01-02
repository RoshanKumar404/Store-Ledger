import type { ISqliteDriver } from './drivers/driver.interface';
import { Migrator } from './migrator';
import { ProductRepository } from './repositories/product.repository';
import { CustomerRepository } from './repositories/customer.repository';
import { SaleRepository } from './repositories/sale.repository';
import { StockRepository } from './repositories/stock.repository';
import { LedgerRepository } from './repositories/ledger.repository';
import { OutboxRepository } from './repositories/outbox.repository';
import { SyncStateRepository } from './repositories/sync-state.repository';
import { ExpenseRepository } from './repositories/expense.repository';
import { StockPurchaseRepository } from './repositories/stock-purchase.repository';
import { StockRequestRepository } from './repositories/stock-request.repository';
import { CashCloseRepository } from './repositories/cash-close.repository';
import { AnalyticsRepository } from './repositories/analytics.repository';
import { istDay, istDateStringFromDay, type PullChange, type UserRole } from '@kirana/shared';
import { useSessionStore } from '../store/session.store';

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
  public readonly role: UserRole;

  public readonly products: ProductRepository;
  public readonly customers: CustomerRepository;
  public readonly sales: SaleRepository;
  public readonly stock: StockRepository;
  public readonly ledger: LedgerRepository;
  public readonly outbox: OutboxRepository;
  public readonly syncState: SyncStateRepository;
  public readonly expenses: ExpenseRepository;
  public readonly stockPurchases: StockPurchaseRepository;
  public readonly stockRequests: StockRequestRepository;
  public readonly cashClose: CashCloseRepository;
  public readonly analytics: AnalyticsRepository;

  private isInitialized: boolean = false;

  constructor(driver: ISqliteDriver, role: UserRole = 'OWNER') {
    this.driver = driver;
    this.role = role;
    this.migrator = new Migrator(driver, role);

    // Initialize repositories with the driver
    this.products = new ProductRepository(driver);
    this.customers = new CustomerRepository(driver);
    this.sales = new SaleRepository(driver);
    this.stock = new StockRepository(driver);
    this.ledger = new LedgerRepository(driver);
    this.outbox = new OutboxRepository(driver);
    this.syncState = new SyncStateRepository(driver);
    this.expenses = new ExpenseRepository(driver);
    this.stockPurchases = new StockPurchaseRepository(driver);
    this.stockRequests = new StockRequestRepository(driver);
    this.cashClose = new CashCloseRepository(driver);
    this.analytics = new AnalyticsRepository(driver);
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
    return await this.driver.withExclusiveTransaction(async (txDriver) => {
      const txDb = new AppDatabase(txDriver, this.role);
      return await action(txDb);
    });
  }

  /**
   * Permanently clears all local database records across all tables (used on account deletion §FE-11).
   */
  async wipeAllData(): Promise<void> {
    await this.driver.withExclusiveTransaction(async (tx) => {
      const existingTables = await tx.getAllAsync<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table';`,
      );
      const names = new Set(existingTables.map((t) => t.name));
      const tablesToClear = [
        'product',
        'product_unit',
        'customer',
        'sale',
        'sale_item',
        'stock_movement',
        'ledger_entry',
        'movement_review',
        'outbox',
        'sync_state',
        'sync_log',
        'expense',
        'stock_purchase',
        'stock_request',
        'stock_level',
        'customer_balance',
        'sale_review',
        'sale_flag',
        'product_cost',
        'sale_item_cost',
        'supplier',
        'purchase',
        'purchase_item',
        'supplier_payment',
        'cash_close',
      ];
      for (const table of tablesToClear) {
        if (names.has(table)) {
          await tx.execAsync(`DELETE FROM ${table};`);
        }
      }
    });
  }

  /**
   * Resets local tables and sync cursor when visibility permissions are revoked (§6.4)
   */
  async handleVisibilityRevocation(revocations: {
    stockViewRevoked?: boolean;
    priceViewRevoked?: boolean;
    creditRevoked?: boolean;
  }): Promise<void> {
    await this.driver.withExclusiveTransaction(async (tx) => {
      if (revocations.stockViewRevoked) {
        await tx.execAsync(`
          DELETE FROM stock_level;
          DELETE FROM stock_movement;
        `);
      }
      if (revocations.creditRevoked) {
        await tx.execAsync(`
          DELETE FROM customer_balance;
          DELETE FROM ledger_entry;
        `);
      }
      if (revocations.priceViewRevoked) {
        await tx.execAsync(`
          UPDATE product SET price_paise = 0;
        `);
      }
      // Reset pull cursor so next pull repopulates fresh permitted state
      await tx.runAsync(
        `INSERT INTO sync_state (key, value) VALUES ('cursor', '0') ON CONFLICT(key) DO UPDATE SET value = '0';`,
      );
    });
  }

  /**
   * Applies pulled server changes atomically inside SQLite.
   */
  async applyPulledChanges(changes: PullChange[]): Promise<void> {
    if (changes.length === 0) return;

    const toEpochMs = (val: unknown): number => {
      if (typeof val === 'number') return val;
      if (typeof val === 'string') {
        const parsed = Date.parse(val);
        return Number.isNaN(parsed) ? Date.now() : parsed;
      }
      return Date.now();
    };

    await this.driver.withExclusiveTransaction(async (tx) => {
      const stockReqRepo = new StockRequestRepository(tx);
      for (const change of changes) {
        const r = change.row;
        switch (change.entity) {
          case 'product':
            await tx.runAsync(
              `INSERT INTO product (id, name, unit, price_paise, low_stock_milli, barcode, deleted_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 name = excluded.name,
                 unit = excluded.unit,
                 price_paise = excluded.price_paise,
                 low_stock_milli = excluded.low_stock_milli,
                 barcode = excluded.barcode,
                 deleted_at = excluded.deleted_at;`,
              [
                String(r.id),
                String(r.name),
                String(r.unit),
                Number(r.price_paise ?? 0),
                Number(r.low_stock_milli ?? 0),
                r.barcode ? String(r.barcode) : null,
                r.deleted_at ? toEpochMs(r.deleted_at) : null,
              ],
            );
            break;

          case 'product_unit':
            await tx.runAsync(
              `INSERT INTO product_unit (id, product_id, name, factor_milli, price_paise, barcode, archived_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 name = excluded.name,
                 price_paise = excluded.price_paise,
                 barcode = excluded.barcode,
                 archived_at = excluded.archived_at;`,
              [
                String(r.id),
                String(r.product_id),
                String(r.name),
                Number(r.factor_milli ?? 1000),
                Number(r.price_paise ?? 0),
                r.barcode ? String(r.barcode) : null,
                r.archived_at ? toEpochMs(r.archived_at) : null,
              ],
            );
            break;

          case 'customer':
            await tx.runAsync(
              `INSERT INTO customer (id, customer_no, name, phone, deleted_at)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 customer_no = COALESCE(excluded.customer_no, customer.customer_no),
                 name = excluded.name,
                 phone = excluded.phone,
                 deleted_at = excluded.deleted_at;`,
              [
                String(r.id),
                r.customer_no ? String(r.customer_no) : null,
                String(r.name),
                r.phone ? String(r.phone) : null,
                r.deleted_at ? toEpochMs(r.deleted_at) : null,
              ],
            );
            break;

          case 'product_unit':
            await tx.runAsync(
              `INSERT INTO product_unit (id, product_id, name, factor_milli, price_paise, barcode, archived_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 name = excluded.name,
                 price_paise = excluded.price_paise,
                 barcode = excluded.barcode,
                 archived_at = excluded.archived_at;`,
              [
                String(r.id),
                String(r.product_id),
                String(r.name),
                Number(r.factor_milli ?? 1000),
                Number(r.price_paise ?? 0),
                r.barcode ? String(r.barcode) : null,
                r.archived_at ? toEpochMs(r.archived_at) : null,
              ],
            );
            break;

          case 'sale':
            await tx.runAsync(
              `INSERT INTO sale (id, bill_no, customer_id, created_by, total_paise, payment, sold_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 bill_no = COALESCE(excluded.bill_no, sale.bill_no),
                 customer_id = excluded.customer_id,
                 total_paise = excluded.total_paise,
                 payment = excluded.payment;`,
              [
                String(r.id),
                r.bill_no ? String(r.bill_no) : null,
                r.customer_id ? String(r.customer_id) : null,
                String(r.created_by),
                Number(r.total_paise),
                String(r.payment),
                toEpochMs(r.sold_at),
              ],
            );
            await tx.runAsync(`DELETE FROM sale_item WHERE sale_id = ?;`, [String(r.id)]);
            break;

          case 'sale_item':
            await tx.runAsync(
              `INSERT OR IGNORE INTO sale_item (
                 id, sale_id, product_id, qty_milli, unit_price_paise, line_total_paise,
                 unit_id, unit_name, unit_factor_milli, base_qty_milli
               )
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
              [
                String(r.id),
                String(r.sale_id),
                String(r.product_id),
                Number(r.qty_milli),
                Number(r.unit_price_paise),
                Number(r.line_total_paise),
                r.unit_id ? String(r.unit_id) : null,
                r.unit_name ? String(r.unit_name) : '',
                Number(r.unit_factor_milli ?? 1000),
                Number(r.base_qty_milli ?? r.qty_milli),
              ],
            );
            break;

          case 'stock_movement':
            await tx.runAsync(
              `INSERT INTO stock_movement (
                 id, product_id, created_by, delta_milli, reason, ref_id, at,
                 entry_unit_id, entry_unit_name, entry_factor_milli, entry_qty_milli
               )
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 product_id = excluded.product_id,
                 created_by = excluded.created_by,
                 delta_milli = excluded.delta_milli,
                 reason = excluded.reason,
                 ref_id = excluded.ref_id,
                 at = excluded.at,
                 entry_unit_id = excluded.entry_unit_id,
                 entry_unit_name = excluded.entry_unit_name,
                 entry_factor_milli = excluded.entry_factor_milli,
                 entry_qty_milli = excluded.entry_qty_milli;`,
              [
                String(r.id),
                String(r.product_id),
                String(r.created_by),
                Number(r.delta_milli),
                String(r.reason),
                r.ref_id ? String(r.ref_id) : null,
                toEpochMs(r.at),
                r.entry_unit_id ? String(r.entry_unit_id) : null,
                r.entry_unit_name ? String(r.entry_unit_name) : null,
                r.entry_factor_milli !== null && r.entry_factor_milli !== undefined
                  ? Number(r.entry_factor_milli)
                  : null,
                r.entry_qty_milli !== null && r.entry_qty_milli !== undefined
                  ? Number(r.entry_qty_milli)
                  : null,
              ],
            );
            break;

          case 'ledger_entry':
            await tx.runAsync(
              `INSERT OR IGNORE INTO ledger_entry (id, customer_id, created_by, delta_paise, reason, ref_id, at)
               VALUES (?, ?, ?, ?, ?, ?, ?);`,
              [
                String(r.id),
                String(r.customer_id),
                String(r.created_by),
                Number(r.delta_paise),
                String(r.reason),
                r.ref_id ? String(r.ref_id) : null,
                toEpochMs(r.at),
              ],
            );
            break;

          case 'movement_review':
            await tx.runAsync(
              `INSERT OR REPLACE INTO movement_review (movement_id, decision, reviewed_by, reviewed_at, note)
               VALUES (?, ?, ?, ?, ?);`,
              [
                String(r.movement_id),
                String(r.decision),
                String(r.reviewed_by),
                toEpochMs(r.reviewed_at),
                r.note ? String(r.note) : null,
              ],
            );
            break;

          case 'stock_request':
            await stockReqRepo.upsertFromServer({
              id: String(r.id),
              product_id: String(r.product_id),
              product_name: r.product_name ? String(r.product_name) : null,
              product_unit: r.product_unit ? String(r.product_unit) : null,
              requested_by: String(r.requested_by),
              requested_by_name: r.requested_by_name
                ? String(r.requested_by_name)
                : r.requested_by_email
                  ? String(r.requested_by_email)
                  : null,
              delta_milli: Number(r.delta_milli),
              reason: r.reason as any,
              note: r.note ? String(r.note) : null,
              status: r.status as any,
              reviewed_by: r.reviewed_by ? String(r.reviewed_by) : null,
              reviewed_at: r.reviewed_at ? toEpochMs(r.reviewed_at) : null,
              review_note: r.review_note ? String(r.review_note) : null,
              requested_at: toEpochMs(r.requested_at),
            });
            break;

          case 'stock_level':
            await tx.runAsync(
              `INSERT INTO stock_level (product_id, stock_milli, updated_at)
               VALUES (?, ?, ?)
               ON CONFLICT(product_id) DO UPDATE SET
                 stock_milli = excluded.stock_milli,
                 updated_at = excluded.updated_at;`,
              [String(r.product_id), Number(r.stock_milli), toEpochMs(r.updated_at ?? Date.now())],
            );
            break;

          case 'customer_balance':
            await tx.runAsync(
              `INSERT INTO customer_balance (customer_id, owed_paise, updated_at)
               VALUES (?, ?, ?)
               ON CONFLICT(customer_id) DO UPDATE SET
                 owed_paise = excluded.owed_paise,
                 updated_at = excluded.updated_at;`,
              [String(r.customer_id), Number(r.owed_paise), toEpochMs(r.updated_at ?? Date.now())],
            );
            break;

          case 'sale_review':
            await tx.runAsync(
              `INSERT INTO sale_review (sale_id, decision, reviewed_by, reviewed_at, note)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(sale_id) DO UPDATE SET
                 decision = excluded.decision,
                 reviewed_by = excluded.reviewed_by,
                 reviewed_at = excluded.reviewed_at,
                 note = excluded.note;`,
              [
                String(r.sale_id),
                String(r.decision),
                String(r.reviewed_by),
                toEpochMs(r.reviewed_at),
                r.note ? String(r.note) : null,
              ],
            );
            break;

          case 'sale_flag':
            if (this.role === 'OWNER') {
              await tx.runAsync(
                `INSERT OR IGNORE INTO sale_flag (id, sale_id, flag, note, created_at)
                 VALUES (?, ?, ?, ?, ?);`,
                [
                  String(r.id),
                  String(r.sale_id),
                  String(r.flag),
                  r.note ? String(r.note) : null,
                  toEpochMs(r.created_at),
                ],
              );
            }
            break;

          case 'product_cost':
            if (this.role === 'OWNER') {
              await tx.runAsync(
                `INSERT INTO product_cost (product_id, avg_cost_paise, updated_at)
                 VALUES (?, ?, ?)
                 ON CONFLICT(product_id) DO UPDATE SET
                   avg_cost_paise = excluded.avg_cost_paise,
                   updated_at = excluded.updated_at;`,
                [
                  String(r.product_id),
                  Number(r.avg_cost_paise),
                  toEpochMs(r.updated_at ?? Date.now()),
                ],
              );
            }
            break;

          case 'expense': {
            const expCreatedAt = toEpochMs(r.created_at ?? r.spent_at);
            const expMode = r.payment_mode
              ? String(r.payment_mode)
              : r.paid_from === 'TILL'
                ? 'CASH'
                : 'BANK';
            const expTitle = r.title ? String(r.title) : String(r.category ?? 'Expense');
            await tx.runAsync(
              `INSERT INTO expense (id, category, title, amount_paise, payment_mode, note, created_at, updated_at, deleted_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 category = excluded.category,
                 title = excluded.title,
                 amount_paise = excluded.amount_paise,
                 payment_mode = excluded.payment_mode,
                 note = excluded.note,
                 updated_at = excluded.updated_at,
                 deleted_at = excluded.deleted_at;`,
              [
                String(r.id),
                String(r.category),
                expTitle,
                Number(r.amount_paise),
                expMode,
                r.note ? String(r.note) : null,
                expCreatedAt,
                toEpochMs(r.updated_at ?? r.created_at ?? r.spent_at),
                r.deleted_at ? toEpochMs(r.deleted_at) : null,
              ],
            );
            break;
          }

          case 'expense_review':
            await tx.runAsync(
              `INSERT INTO expense_review (expense_id, decision, reviewed_by, reviewed_at, note)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(expense_id) DO UPDATE SET
                 decision = excluded.decision,
                 reviewed_by = excluded.reviewed_by,
                 reviewed_at = excluded.reviewed_at,
                 note = excluded.note;`,
              [
                String(r.expense_id),
                String(r.decision),
                String(r.reviewed_by ?? 'owner'),
                toEpochMs(r.reviewed_at),
                r.note ? String(r.note) : null,
              ],
            );
            if (String(r.decision) === 'REJECTED') {
              await tx.runAsync(
                `UPDATE expense SET deleted_at = COALESCE(deleted_at, ?) WHERE id = ?;`,
                [toEpochMs(r.reviewed_at), String(r.expense_id)],
              );
            }
            break;

          case 'supplier':
            if (this.role === 'OWNER') {
              await tx.runAsync(
                `INSERT INTO supplier (id, name, phone, address, balance_paise, created_at, deleted_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(id) DO UPDATE SET
                   name = excluded.name,
                   phone = excluded.phone,
                   address = excluded.address,
                   balance_paise = excluded.balance_paise,
                   deleted_at = excluded.deleted_at;`,
                [
                  String(r.id),
                  String(r.name),
                  r.phone ? String(r.phone) : null,
                  r.address ? String(r.address) : null,
                  Number(r.balance_paise ?? 0),
                  toEpochMs(r.created_at),
                  r.deleted_at ? toEpochMs(r.deleted_at) : null,
                ],
              );
            }
            break;

          case 'purchase':
            if (this.role === 'OWNER' && r.supplier_id) {
              await tx.runAsync(
                `INSERT INTO purchase (id, supplier_id, total_paise, invoice_no, purchased_at, bill_image_uri)
                 VALUES (?, ?, ?, ?, ?, NULL)
                 ON CONFLICT(id) DO UPDATE SET supplier_id = excluded.supplier_id,
                   total_paise = excluded.total_paise, invoice_no = excluded.invoice_no,
                   purchased_at = excluded.purchased_at;`,
                [String(r.id), String(r.supplier_id), Number(r.total_paise), r.invoice_no ? String(r.invoice_no) : null,
                  toEpochMs(r.purchased_at ?? r.bought_at)],
              );
            }
            break;

          case 'purchase_item':
            if (this.role === 'OWNER') {
              const qtyMilli = Number(r.qty_milli);
              const unitCostPaise = Number(r.unit_cost_paise);
              await tx.runAsync(
                `INSERT INTO purchase_item (id, purchase_id, product_id, qty_milli, unit_cost_paise, line_total_paise)
                 VALUES (?, ?, ?, ?, ?, ?)
                 ON CONFLICT(id) DO UPDATE SET qty_milli = excluded.qty_milli,
                   unit_cost_paise = excluded.unit_cost_paise, line_total_paise = excluded.line_total_paise;`,
                [String(r.id), String(r.purchase_id), String(r.product_id), qtyMilli, unitCostPaise,
                  Math.round((qtyMilli * unitCostPaise) / 1000)],
              );
            }
            break;

          case 'supplier_payment':
            if (this.role === 'OWNER') {
              await tx.runAsync(
                `INSERT INTO supplier_payment (id, supplier_id, purchase_id, amount_paise, payment_mode, paid_at, note)
                 VALUES (?, ?, ?, ?, ?, ?, NULL)
                 ON CONFLICT(id) DO UPDATE SET supplier_id = excluded.supplier_id,
                   purchase_id = excluded.purchase_id, amount_paise = excluded.amount_paise,
                   payment_mode = excluded.payment_mode, paid_at = excluded.paid_at;`,
                [String(r.id), String(r.supplier_id), r.purchase_id ? String(r.purchase_id) : null,
                  Number(r.amount_paise), String(r.method), toEpochMs(r.paid_at)],
              );
            }
            break;

          case 'cash_close':
            if (this.role === 'OWNER') {
              await tx.runAsync(
                `INSERT INTO cash_close (id, closed_date, created_by, counted_paise, expected_paise, diff_paise, closed_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(id) DO UPDATE SET
                   counted_paise = excluded.counted_paise,
                   expected_paise = excluded.expected_paise,
                   diff_paise = excluded.diff_paise;`,
                [
                  String(r.id),
                  String(r.closed_date),
                  String(r.created_by),
                  Number(r.counted_paise),
                  r.expected_paise !== undefined && r.expected_paise !== null
                    ? Number(r.expected_paise)
                    : null,
                  r.diff_paise !== undefined && r.diff_paise !== null
                    ? Number(r.diff_paise)
                    : null,
                  toEpochMs(r.closed_at),
                ],
              );
            } else {
              await tx.runAsync(
                `INSERT INTO cash_close (id, closed_date, created_by, counted_paise, closed_at)
                 VALUES (?, ?, ?, ?, ?)
                 ON CONFLICT(id) DO UPDATE SET
                   counted_paise = excluded.counted_paise;`,
                [
                  String(r.id),
                  String(r.closed_date),
                  String(r.created_by),
                  Number(r.counted_paise),
                  toEpochMs(r.closed_at),
                ],
              );
            }
            break;

          case 'shop_profile':
            await tx.runAsync(
              `INSERT INTO shop_profile (id, name, address, phone, gstin, bill_footer, bill_show_staff, bill_width, office_start_time, office_end_time)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 name = excluded.name,
                 address = excluded.address,
                 phone = excluded.phone,
                 gstin = excluded.gstin,
                 bill_footer = excluded.bill_footer,
                 bill_show_staff = excluded.bill_show_staff,
                 bill_width = excluded.bill_width,
                 office_start_time = excluded.office_start_time,
                 office_end_time = excluded.office_end_time;`,
              [
                String(r.id),
                String(r.name),
                r.address ? String(r.address) : null,
                r.phone ? String(r.phone) : null,
                r.gstin ? String(r.gstin) : null,
                r.bill_footer ? String(r.bill_footer) : null,
                r.bill_show_staff ? 1 : 0,
                r.bill_width ? String(r.bill_width) : 'MM80',
                r.office_start_time ? String(r.office_start_time) : null,
                r.office_end_time ? String(r.office_end_time) : null,
              ],
            );
            useSessionStore
              .getState()
              .setOfficeHours(
                r.office_start_time ? String(r.office_start_time) : null,
                r.office_end_time ? String(r.office_end_time) : null,
              );
            break;

          case 'user_directory':
            await tx.runAsync(
              `INSERT INTO user_directory (id, name, display_name, role, active)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 name = excluded.name,
                 display_name = excluded.display_name,
                 role = excluded.role,
                 active = excluded.active;`,
              [
                String(r.id),
                r.name ? String(r.name) : null,
                r.display_name ? String(r.display_name) : null,
                String(r.role ?? 'SALESMAN'),
                r.active === false ? 0 : 1,
              ],
            );
            break;

          case 'attendance_event': {
            const atMs = toEpochMs(r.at);
            const workDate = r.work_date ? String(r.work_date).slice(0, 10) : istDateStringFromDay(istDay(atMs));
            await tx.runAsync(
              `INSERT INTO attendance_event (id, user_id, work_date, kind, status, at, skew_seconds, marked_by, note)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 status = excluded.status,
                 at = excluded.at,
                 skew_seconds = excluded.skew_seconds,
                 note = excluded.note;`,
              [
                String(r.id),
                String(r.user_id),
                workDate,
                String(r.kind),
                r.status ? String(r.status) : null,
                atMs,
                r.skew_seconds !== undefined && r.skew_seconds !== null ? Number(r.skew_seconds) : null,
                String(r.marked_by ?? r.user_id),
                r.note ? String(r.note) : null,
              ],
            );
            break;
          }
        }

        if (this.role === 'OWNER') {
          const mark = async (kind: 'SALES' | 'PRODUCT' | 'CUSTOMER' | 'SUPPLIER', ms: number) => {
            await tx.runAsync(`INSERT OR IGNORE INTO rollup_dirty (kind, day) VALUES (?, ?);`, [
              kind,
              istDay(ms),
            ]);
          };
          if (change.entity === 'sale') {
            const ms = toEpochMs(r.sold_at);
            await mark('SALES', ms);
            await mark('PRODUCT', ms);
            await mark('CUSTOMER', ms);
          } else if (change.entity === 'ledger_entry') {
            await mark('CUSTOMER', toEpochMs(r.at));
          } else if (change.entity === 'purchase') {
            await mark('SUPPLIER', toEpochMs(r.purchased_at ?? r.bought_at));
          } else if (change.entity === 'supplier_payment') {
            await mark('SUPPLIER', toEpochMs(r.paid_at));
          } else if (change.entity === 'sale_review' || change.entity === 'sale_item_cost') {
            const saleId = r.sale_id ? String(r.sale_id) : null;
            if (saleId) {
              const sRow = await tx.getFirstAsync<{ sold_at: number }>(
                `SELECT sold_at FROM sale WHERE id = ?;`,
                [saleId],
              );
              if (sRow) {
                await mark('SALES', sRow.sold_at);
                await mark('PRODUCT', sRow.sold_at);
                await mark('CUSTOMER', sRow.sold_at);
              }
            }
          }
        }
        if (r.op_id) {
          await tx.runAsync(`DELETE FROM outbox WHERE op_id = ?;`, [String(r.op_id)]);
        }
      }
    });

    // Repair bill_seq / customer_seq from highest own-device numbers pulled (§FE-40)
    await this.syncState.repairCountersFromPulled().catch(() => {});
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
let currentDbName: string | null = null;
let dbInitPromise: Promise<AppDatabase> | null = null;

export function getDatabaseNameForUser(userId?: string | null): string {
  return userId ? `kirana_${userId}.db` : 'kirana_ledger.db';
}

export async function resetDatabaseInstance(): Promise<void> {
  if (dbInitPromise) {
    try {
      await dbInitPromise;
    } catch {
      // Ignore
    }
  }
  if (defaultDatabaseInstance) {
    const inst = defaultDatabaseInstance;
    defaultDatabaseInstance = null;
    currentDbName = null;
    try {
      await inst.close();
    } catch {
      // Ignore
    }
  }
}

/**
 * Factory for production React Native / Expo runtime
 */
export async function getDatabase(
  databaseName?: string,
  userRole?: UserRole,
): Promise<AppDatabase> {
  const session = useSessionStore.getState();
  const targetDbName = databaseName || getDatabaseNameForUser(session.user?.id);
  const role = userRole || session.user?.role || 'OWNER';

  if (defaultDatabaseInstance && currentDbName === targetDbName) {
    return defaultDatabaseInstance;
  }

  while (dbInitPromise) {
    await dbInitPromise;
    if (defaultDatabaseInstance && currentDbName === targetDbName) {
      return defaultDatabaseInstance;
    }
  }

  dbInitPromise = (async () => {
    try {
      if (defaultDatabaseInstance && currentDbName !== targetDbName) {
        const oldInst = defaultDatabaseInstance;
        defaultDatabaseInstance = null;
        currentDbName = null;
        try {
          await oldInst.close();
        } catch {
          // Ignore
        }
      }

      if (!defaultDatabaseInstance) {
        const { ExpoSqliteDriver } = await import('./drivers/expo-driver');
        const driver = await ExpoSqliteDriver.create(targetDbName);
        const newInstance = new AppDatabase(driver, role);
        await newInstance.init();
        defaultDatabaseInstance = newInstance;
        currentDbName = targetDbName;
      }
      return defaultDatabaseInstance;
    } finally {
      dbInitPromise = null;
    }
  })();

  return await dbInitPromise;
}
