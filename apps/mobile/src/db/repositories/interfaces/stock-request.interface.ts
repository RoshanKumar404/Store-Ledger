import type { ReviewDecision, StockRequestReason, StockRequestStatus } from '@kirana/shared';

export interface StockRequestRow {
  id: string;
  product_id: string;
  product_name: string | null;
  product_unit: string | null;
  requested_by: string;
  requested_by_name: string | null;
  delta_milli: number;
  reason: StockRequestReason;
  note: string | null;
  status: StockRequestStatus;
  reviewed_by: string | null;
  reviewed_at: number | null;
  review_note: string | null;
  requested_at: number;
}

export interface CreateStockRequestInput {
  id?: string;
  productId: string;
  productName?: string | null;
  productUnit?: string | null;
  requestedBy: string;
  requestedByName?: string | null;
  deltaMilli: number;
  reason: StockRequestReason;
  note?: string | null;
  requestedAt?: number;
}

export interface DecideStockRequestInput {
  requestId: string;
  decision: ReviewDecision;
  reviewedBy: string;
  movementId?: string;
  reviewNote?: string | null;
  reviewedAt?: number;
}

export interface IStockRequestRepository {
  create(input: CreateStockRequestInput): Promise<StockRequestRow>;
  list(status?: StockRequestStatus, limit?: number): Promise<StockRequestRow[]>;
  listByUser(userId: string, limit?: number): Promise<StockRequestRow[]>;
  countPending(): Promise<number>;
  markDecided(input: DecideStockRequestInput): Promise<void>;
  upsertFromServer(row: Partial<StockRequestRow> & { id: string }): Promise<void>;
}
