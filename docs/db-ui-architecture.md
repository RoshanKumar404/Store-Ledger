# Kirana Ledger — Database Schema & APK UI Mapping

This document analyses the **Mobile SQLite** schema (`kirana_<userId>.db`), the **Server PostgreSQL** schema, and how every table maps through repositories and services to the **UI screens and modals** in the Android APK.

---

## 1. High-Level Data & Sync Architecture

```mermaid
flowchart LR
  subgraph UI["APK UI Layer (Screens and Modals)"]
    Sell["SellScreen + CheckoutModal + MyBillsModal + ReceiptModal"]
    Report["TodayScreen + SalesMonthlyGraph + OwnerReviewInboxScreen"]
    Stock["ProductCatalogScreen + StockSheetModal + StockRequestsModal"]
    Cust["CustomerListScreen + CustomerLedgerScreen + RecordPaymentModal"]
    Admin["AddTransactionModal + CashCloseModal + SettingsModal + ShopProfileModal + ExportModal + SyncHealthModal"]
  end

  subgraph Services["Hooks and Services"]
    PosSvc["PosService and bill-export.service"]
    TodaySvc["TodayService and StockRequestService"]
    ProdSvc["useProducts + ProductService + StockService"]
    CustSvc["useCustomers + CustomerService + LedgerService"]
    SyncSvc["sync.service and SyncEngine"]
  end

  subgraph SQLite["Mobile SQLite (Per-User Role-Isolated DB)"]
    CoreTbls["product, customer, sale, sale_item, expense, stock_purchase"]
    Streams["stock_movement, ledger_entry, stock_request, cash_close"]
    Projections["stock_level, customer_balance, sale_review, expense_review, sale_flag"]
    MetaTbls["shop_profile, user_directory, outbox, sync_state, sync_log"]
  end

  subgraph Server["Fastify API + PostgreSQL"]
    SyncAPI["POST /sync/push and GET /sync/pull"]
    PG["PostgreSQL (shop, app_user, device, change_log, processed_op, business tables)"]
  end

  Sell --> PosSvc --> CoreTbls
  Report --> TodaySvc --> CoreTbls
  Report --> TodaySvc --> Projections
  Stock --> ProdSvc --> Streams
  Cust --> CustSvc --> Streams
  Admin --> MetaTbls
  Admin --> CoreTbls

  CoreTbls --> MetaTbls
  Streams --> MetaTbls
  MetaTbls -->|"Pending Outbox Ops"| SyncSvc
  SyncSvc <-->|"HTTPS JSON + x-protocol-version"| SyncAPI
  SyncAPI <--> PG
```

---

## 2. Entity-Relationship Diagram (Core & Sync Schema)

```mermaid
erDiagram
  shop ||--o{ app_user : employs
  shop ||--o{ device : registers
  shop ||--o{ staff_invite : issues
  shop ||--o{ product : owns
  shop ||--o{ customer : tracks
  shop ||--o{ sale : records
  shop ||--o{ expense : incurs
  shop ||--o{ change_log : sequences

  app_user ||--o{ refresh_token : holds
  app_user ||--o{ sale : creates
  app_user ||--o{ stock_movement : logs
  app_user ||--o{ stock_request : submits

  product ||--o{ sale_item : sold_in
  product ||--o{ stock_movement : tracks
  product ||--o| stock_level : projects
  product ||--o| product_cost : costs
  product ||--o{ stock_request : requested_for

  customer ||--o{ sale : buys_on
  customer ||--o{ ledger_entry : has_entries
  customer ||--o| customer_balance : projects

  sale ||--|{ sale_item : contains
  sale ||--o| sale_review : reviewed_by
  sale ||--o{ sale_flag : flagged_with

  sale_item ||--o| sale_item_cost : snapshots

  stock_movement ||--o| movement_review : reviewed_by
  expense ||--o| expense_review : reviewed_by

  supplier ||--o{ purchase : supplies
  supplier ||--o{ supplier_payment : paid_via
  purchase ||--|{ purchase_item : contains
```

---

## 3. UI Screen → Service → SQLite Table Mapping

```mermaid
flowchart TD
  subgraph Tab1["Sales Tab"]
    S1["SellScreen"]
    S2["CheckoutModal"]
    S3["MyBillsModal"]
    S4["ReceiptModal"]
  end

  subgraph Tab2["Stock Tab"]
    K1["ProductCatalogScreen"]
    K2["ProductFormModal"]
    K3["StockSheetModal"]
    K4["StockRequestsModal"]
  end

  subgraph Tab3["Report Tab (Owner Only)"]
    R1["TodayScreen"]
    R2["SalesMonthlyGraph"]
    R3["OwnerReviewInboxScreen"]
    R4["CashCloseModal"]
  end

  subgraph Tab4["Customers and Settings"]
    C1["CustomerListScreen + CustomerFormModal"]
    C2["CustomerLedgerScreen + RecordPaymentModal"]
    A1["AddTransactionModal (Owner Only)"]
    A2["SettingsModal + ShopProfileModal + ExportModal + SyncHealthModal"]
  end

  S1 -->|"Read catalog + next bill_no"| T_Prod["product, stock_level, stock_movement, sync_state"]
  S2 -->|"Create sale + deduct stock + queue op"| T_Sale["sale, sale_item, stock_movement, ledger_entry, outbox"]
  S3 -->|"Keyset search + date-grouped list"| T_Sale
  S4 -->|"Print/PDF bill + seller + shop header"| T_Meta["sale, sale_item, customer, shop_profile, user_directory"]

  K1 -->|"Search + low-stock filter"| T_Prod
  K2 -->|"Create/update/delete product"| T_Prod
  K3 -->|"Add stock + optional purchase price"| T_Stock["stock_movement, stock_request, stock_purchase, outbox"]
  K4 -->|"Approve/reject staff stock proposals"| T_Stock

  R1 -->|"Daily/date-picked KPIs + 7-day cards + low stock"| T_Rep["sale, ledger_entry, expense, stock_purchase, product"]
  R2 -->|"Monthly daily revenue curve"| T_Rep
  R3 -->|"Verify/void employee sales + review expenses"| T_Rev["sale, sale_review, sale_flag, expense, expense_review, outbox"]
  R4 -->|"Record till cash close"| T_Close["cash_close, outbox"]

  C1 -->|"Customer list + derived Udhaar balance"| T_Cust["customer, customer_balance, ledger_entry, outbox"]
  C2 -->|"Running balance + collect payment"| T_Cust

  A1 -->|"Store expense + stock payment"| T_Exp["expense, stock_purchase, outbox"]
  A2 -->|"Staff admin, shop profile, CSV export, outbox retry"| T_Admin["shop_profile, user_directory, outbox, sync_state"]
```

---

## 4. Complete Database-to-UI Reference Matrix

### A. Mobile SQLite Tables (`apps/mobile/src/db/migrations/001`–`008`)

| Table | Role Visibility | Repository / Query | Where Used in APK UI |
| :--- | :--- | :--- | :--- |
| `product` | All roles (`price_paise` omitted for Storeman without `price_view`) | `ProductRepository` | `ProductCatalogScreen`, `ProductFormModal`, `SellScreen`, `TodayScreen` (Low Stock), `StockSheetModal` |
| `stock_level` | Staff projection (`SALESMAN`, `STOREMAN`) | `ProductRepository` | `ProductCatalogScreen`, `SellScreen`, `StockSheetModal` (merged with recent `stock_movement`) |
| `stock_movement` | Owner (all), Staff (own only) | `StockRepository`, `ProductRepository` | `StockSheetModal`, `ProductCatalogScreen`, `SellScreen`, `TodayScreen` (Bought count) |
| `movement_review` | Owner, Staff (own) | `StockRepository`, `ProductRepository` | Excludes `REJECTED` movements from derived stock across `SellScreen`, `ProductCatalogScreen`, `TodayScreen` |
| `stock_request` | All roles (Owner all, Staff own) | `StockRequestRepository` | `StockSheetModal` (employee submit), `StockRequestsModal` (approve/reject), `TodayScreen` (pending banner), `SettingsModal` (staff request status) |
| `customer` | `OWNER`, `SALESMAN` | `CustomerRepository` | `CustomerListScreen`, `CustomerFormModal`, `CustomerLedgerScreen`, `SellScreen` (customer picker), `MyBillsModal`, `ReceiptModal` |
| `customer_balance` | Staff (`sell_credit`) | `CustomerRepository` | `CustomerListScreen`, `CustomerLedgerScreen` |
| `ledger_entry` | `OWNER` (and local writes on `SALESMAN`) | `LedgerRepository` | `CustomerListScreen`, `CustomerLedgerScreen`, `RecordPaymentModal`, `TodayScreen` (Udhaar given/collected & Monthly Udhaar), `CheckoutModal` |
| `sale` | `OWNER`, `SALESMAN` (own) | `SaleRepository`, `v31-queries` | `CheckoutModal` / `SellScreen`, `MyBillsModal`, `ReceiptModal`, `OwnerReviewInboxScreen`, `TodayScreen`, `SalesMonthlyGraph`, `ExportModal` |
| `sale_item` | `OWNER`, `SALESMAN` (own) | `SaleRepository`, `v31-queries` | `CheckoutModal`, `ReceiptModal` (bill items), `OwnerReviewInboxScreen` (tap bill → `ReceiptModal`), `ExportModal` |
| `sale_review` | `OWNER`, `SALESMAN` | `SaleRepository` | `OwnerReviewInboxScreen` (Verify / Void), `MyBillsModal` (Verified / Cancelled / Unverified chips), `TodayScreen` (excludes voided) |
| `sale_flag` | `OWNER` only | `SaleRepository` | `OwnerReviewInboxScreen` (Anomaly warning), `MyBillsModal` (flag count chip) |
| `expense` | All roles (synced for Owner & Salesman) | `ExpenseRepository` | `AddTransactionModal`, `TodayScreen` (Today's / Day / Monthly Expenses), `OwnerReviewInboxScreen` (Expenses tab), `ExportModal` |
| `expense_review` | All roles | `ExpenseRepository` | `OwnerReviewInboxScreen` (Approve / Reject), `TodayScreen` (filters out rejected) |
| `stock_purchase` | `OWNER` only | `StockPurchaseRepository` | `AddTransactionModal` (New Stock Payment), `StockSheetModal` (optional Purchasing Price), `TodayScreen` (Bought Today / Month + Bought list modal) |
| `cash_close` | All roles (Staff omits `expected_paise`, `diff_paise`) | `CashCloseRepository` | `CashCloseModal` (opened from `TodayScreen` Day Close button) |
| `shop_profile` | All roles | `v31-queries` | `ShopProfileModal`, `ReceiptModal` / `bill-export.service` (header, footer, GSTIN, width), `app/index.tsx` (office hours check) |
| `user_directory` | All roles | `v31-queries` | `OwnerReviewInboxScreen` (staff name), `ReceiptModal` / `bill-export.service` (seller name on bill), `SettingsModal` |
| `outbox` | All roles | `OutboxRepository` | Every write (`Sale`, `Product`, `Customer`, `Expense`, `Stock`, `Review`, `CashClose`), `SettingsModal` (Outbox Integrity), `SyncHealthModal`, `SellScreen` (`Sync` / `Retry` pill) |
| `sync_state` | All roles | `SyncStateRepository` | `SellScreen` (`device_code` + `bill_seq`), `CustomerFormModal` (`customer_seq`), `SyncHealthModal` (`cursor`, `device_id`), `SyncEngine` lease |
| `sync_log` | All roles | `database.ts` | Internal sync telemetry |
| `supplier`, `purchase`, `purchase_item`, `supplier_payment`, `product_cost`, `sale_item_cost` | `OWNER` only | Schema ready in `004_v3_projections_and_reviews.ts` & `database.ts` pull handler | Pulled from server for Owner; reserved for supplier/COGS reporting & future supplier UI |

---

### B. Server-Only PostgreSQL Tables (`apps/server/src/migrations/001`–`008`)

| Table | Purpose | Server Endpoints / Sync Role |
| :--- | :--- | :--- |
| `shop` | Multi-tenant shop root (`name`, `join_code`, `last_seq`, GSTIN, bill config, `office_start_time`, `office_end_time`) | `/auth/register`, `/shop/profile`, `/sync/pull` (`shop_profile`) |
| `app_user` | Owner (`email` + password) & Staff (`username` + 6-digit PIN, `role`, `permissions` JSONB, `active`, `version`, `deleted_at`) | `/auth/*`, `/staff/*`, `/sync/pull` (`me` & `user_directory`) |
| `refresh_token` | Rotating refresh token families + `device_id` | `/auth/login`, `/auth/staff-login`, `/auth/refresh`, `/auth/logout` |
| `staff_invite` | Single-use 8-char invite codes with preset role & permissions | `/staff/invite`, `/auth/join` |
| `device` | Per-shop device registry assigning unique `device_code` (`D1`, `D2`, `D3`, ...) | `registerOrGetDeviceCode`, `/sync/push` bill/customer prefix validation |
| `change_log` | Monotonic per-shop sequence `(shop_id, seq, entity, entity_id, op_id)` | `/sync/push` appends; `/sync/pull?cursor=...` streams deltas |
| `processed_op` | Idempotency ledger `(shop_id, op_id, payload_hash, result)` | `/sync/push` duplicate/replay protection |
| `audit_log` | Security & admin audit trail (`STAFF_UPDATE`, `STAFF_DELETE`, etc.) | `/staff/*`, `GET /audit` |
| `schema_migrations` | Applied SQL migration version tracking | `DatabaseMigrator` on server boot |

---

## 5. Role-Based Table Isolation Summary

1. **Owner (`OWNER`)**: Has full local tables, computes live stock from `stock_movement` and customer balances from `ledger_entry`, sees all tabs (`Add`, `Sales`, `Stock`, `Report`), and verifies employee sales in `OwnerReviewInboxScreen`.
2. **Salesman (`SALESMAN`)**: Has `sale`, `sale_item`, `customer`, `expense`, `stock_level`, `customer_balance`, and own `stock_movement` / `ledger_entry`; receives unique `device_code` (`D2`, `D3`, ...) so offline bills never collide; `Add` dock tab is hidden.
3. **Storeman (`STOREMAN`)**: Has `product` (with `price_paise` stripped by server when `price_view` is false), `stock_level`, `stock_request`, and `shop_profile`; cannot create/edit products or see financial/sales/customer tables; submits stock updates via `StockSheetModal`.
