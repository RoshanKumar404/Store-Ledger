export interface ProductRow {
  id: string;
  name: string;
  unit: 'pc' | 'kg' | 'l';
  price_paise: number;
  low_stock_milli: number;
  barcode: string | null;
  deleted_at: number | null;
}

export interface ProductWithStock extends ProductRow {
  stock_milli: number;
}

export interface ProductInput {
  id: string;
  name: string;
  unit: 'pc' | 'kg' | 'l';
  price_paise: number;
  low_stock_milli?: number;
  barcode?: string | null;
  deleted_at?: number | null;
}

export interface IProductRepository {
  findById(id: string): Promise<ProductRow | null>;
  findAllWithStock(searchQuery?: string, lowStockOnly?: boolean): Promise<ProductWithStock[]>;
  upsert(product: ProductInput): Promise<void>;
  softDelete(id: string, deletedAt?: number): Promise<void>;
  count(): Promise<number>;
}
