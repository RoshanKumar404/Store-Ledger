export interface SaleItemInput {
  productId: string;
  qtyMilli: number;
  unitPricePaise: number;
  unitId?: string | null;
  unitName?: string;
  unitFactorMilli?: number;
  baseQtyMilli?: number;
}

export interface CheckoutInput {
  saleId?: string;
  customerId?: string | null;
  createdBy?: string;
  payment: 'CASH' | 'UPI' | 'CREDIT';
  soldAt?: number;
  items: SaleItemInput[];
}

export interface EditSaleInput {
  saleId: string;
  customerId?: string | null;
  payment: 'CASH' | 'UPI' | 'CREDIT';
  items: SaleItemInput[];
  editedBy: string;
}

export interface CheckoutResult {
  saleId: string;
  billNo: string;
  totalPaise: number;
  opId: string;
  itemsCount: number;
}

export interface SaleRow {
  id: string;
  bill_no?: string | null;
  customer_id: string | null;
  created_by: string;
  total_paise: number;
  payment: 'CASH' | 'UPI' | 'CREDIT';
  sold_at: number;
}

export interface SaleItemRow {
  id: string;
  sale_id: string;
  product_id: string;
  qty_milli: number;
  unit_price_paise: number;
  line_total_paise: number;
  unit_id?: string | null;
  unit_name?: string | null;
  unit_factor_milli?: number;
  base_qty_milli?: number;
}

export interface SaleWithItems extends SaleRow {
  items: SaleItemRow[];
}

export interface SalesSummaryRow {
  total_paise: number;
  sales_count: number;
  cash_paise: number;
  upi_paise: number;
  credit_paise: number;
}

export interface DailySalesDataPoint {
  date: string; // YYYY-MM-DD
  dayNumber: number; // 1..31
  total_paise: number;
  count: number;
}

export interface BillsPageFilter {
  search?: string;
  payment?: 'CASH' | 'UPI' | 'CREDIT';
  status?: 'ACTIVE' | 'CANCELLED' | 'UNVERIFIED';
  customerId?: string;
  createdBy?: string;
  excludeCreatedBy?: string;
  excludeEditedAndVerified?: boolean;
  dateFromMs?: number;
  dateToMs?: number;
  includeFlagCount?: boolean;
  cursor?: { soldAt: number; id: string } | null;
  limit?: number;
}

export interface BillsListRow {
  id: string;
  bill_no: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_no: string | null;
  created_by: string;
  created_by_name?: string | null;
  created_by_role?: string | null;
  total_paise: number;
  payment: 'CASH' | 'UPI' | 'CREDIT';
  sold_at: number;
  decision: string | null;
  review_note: string | null;
  flag_count: number;
}

export interface CustomerPurchaseSummary {
  bills: number;
  total_paise: number;
  avg_bill_paise: number;
  last_at: number | null;
}

export interface CustomerTopProductRow {
  product_id: string;
  name: string;
  unit: string;
  qty_milli: number;
}

export interface ISaleRepository {
  executeCheckout(input: CheckoutInput): Promise<CheckoutResult>;
  editSale(input: EditSaleInput): Promise<CheckoutResult>;
  findById(id: string): Promise<SaleWithItems | null>;
  findRecent(limit?: number): Promise<SaleRow[]>;
  getFrequentProductIds(limit?: number): Promise<string[]>;
  getSalesSummaryBetween(startMs: number, endMs: number, ownerId?: string): Promise<SalesSummaryRow>;
  getDailySalesBetween(startMs: number, endMs: number, ownerId?: string): Promise<DailySalesDataPoint[]>;
  getEarliestActivityAt(): Promise<number | null>;
  queryBillsPage(filter: BillsPageFilter): Promise<BillsListRow[]>;
  getDistinctBillSellers(excludeUserId: string): Promise<Array<{ id: string; name: string }>>;
  getCustomerPurchaseSummary(customerId: string, createdBy?: string): Promise<CustomerPurchaseSummary>;
  getCustomerTopProducts(customerId: string, limit?: number): Promise<CustomerTopProductRow[]>;
}
