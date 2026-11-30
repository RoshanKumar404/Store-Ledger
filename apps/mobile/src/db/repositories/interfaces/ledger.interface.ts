export interface LedgerEntryRow {
  id: string;
  customer_id: string;
  created_by: string;
  delta_paise: number;
  reason: 'CREDIT_SALE' | 'PAYMENT' | 'OPENING' | 'SETTLEMENT';
  ref_id: string | null;
  at: number;
}

export interface LedgerEntryInput {
  id?: string;
  customer_id: string;
  created_by: string;
  delta_paise: number;
  reason: 'CREDIT_SALE' | 'PAYMENT' | 'OPENING' | 'SETTLEMENT';
  ref_id?: string | null;
  at?: number;
}

export interface LedgerSummaryRow {
  credit_given_paise: number;
  payments_received_paise: number;
}

export interface ILedgerRepository {
  getCustomerBalancePaise(customerId: string): Promise<number>;
  recordEntry(entry: LedgerEntryInput): Promise<string>;
  getEntriesForCustomer(customerId: string, limit?: number): Promise<LedgerEntryRow[]>;
  getLedgerSummaryBetween(startMs: number, endMs: number): Promise<LedgerSummaryRow>;
}
