import type { StockReason } from '@kirana/shared';

export interface StockMovementRow {
  id: string;
  product_id: string;
  created_by: string;
  delta_milli: number;
  reason: StockReason;
  ref_id: string | null;
  at: number;
  entry_unit_id?: string | null;
  entry_unit_name?: string | null;
  entry_factor_milli?: number | null;
  entry_qty_milli?: number | null;
}

export interface StockMovementInput {
  id?: string;
  product_id: string;
  created_by: string;
  delta_milli: number;
  reason: StockReason;
  ref_id?: string | null;
  at?: number;
  entry_unit_id?: string | null;
  entry_unit_name?: string | null;
  entry_factor_milli?: number | null;
  entry_qty_milli?: number | null;
}

export interface IStockRepository {
  getCurrentStockMilli(productId: string): Promise<number>;
  recordMovement(movement: StockMovementInput): Promise<string>;
  getMovementsForProduct(productId: string, limit?: number): Promise<StockMovementRow[]>;
}
