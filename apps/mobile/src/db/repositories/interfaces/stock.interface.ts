export interface StockMovementRow {
  id: string;
  product_id: string;
  created_by: string;
  delta_milli: number;
  reason: 'SALE' | 'PURCHASE' | 'RETURN' | 'DAMAGE' | 'COUNT' | 'AUDIT';
  ref_id: string | null;
  at: number;
}

export interface StockMovementInput {
  id?: string;
  product_id: string;
  created_by: string;
  delta_milli: number;
  reason: 'SALE' | 'PURCHASE' | 'RETURN' | 'DAMAGE' | 'COUNT' | 'AUDIT';
  ref_id?: string | null;
  at?: number;
}

export interface IStockRepository {
  getCurrentStockMilli(productId: string): Promise<number>;
  recordMovement(movement: StockMovementInput): Promise<string>;
  getMovementsForProduct(productId: string, limit?: number): Promise<StockMovementRow[]>;
}
