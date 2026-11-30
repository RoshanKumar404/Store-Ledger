export interface SaleItemInput {
  productId: string;
  qtyMilli: number;
  unitPricePaise: number;
}

export interface CheckoutInput {
  saleId?: string;
  customerId?: string | null;
  createdBy?: string;
  payment: 'CASH' | 'UPI' | 'CREDIT';
  soldAt?: number;
  items: SaleItemInput[];
}

export interface CheckoutResult {
  saleId: string;
  totalPaise: number;
  opId: string;
  itemsCount: number;
}

export interface SaleRow {
  id: string;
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

export interface ISaleRepository {
  executeCheckout(input: CheckoutInput): Promise<CheckoutResult>;
  findById(id: string): Promise<SaleWithItems | null>;
  findRecent(limit?: number): Promise<SaleRow[]>;
  getFrequentProductIds(limit?: number): Promise<string[]>;
  getSalesSummaryBetween(startMs: number, endMs: number): Promise<SalesSummaryRow>;
  getDailySalesBetween(startMs: number, endMs: number): Promise<DailySalesDataPoint[]>;
}
