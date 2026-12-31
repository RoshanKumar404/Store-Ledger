import type { UnitOption } from '@kirana/shared';

export interface ProductRow {
  id: string;
  name: string;
  unit: string;
  price_paise: number;
  low_stock_milli: number;
  barcode: string | null;
  deleted_at: number | null;
}

export interface ProductWithStock extends ProductRow {
  stock_milli: number;
  units?: UnitOption[];
}

export interface ProductInput {
  id: string;
  name: string;
  unit: string;
  price_paise: number;
  low_stock_milli?: number;
  barcode?: string | null;
  deleted_at?: number | null;
}

export interface ProductUnitInput {
  id: string;
  product_id: string;
  name: string;
  factor_milli: number;
  price_paise: number;
  barcode?: string | null;
  archived_at?: number | null;
}

export interface IProductRepository {
  findById(id: string): Promise<ProductRow | null>;
  findAllWithStock(searchQuery?: string, lowStockOnly?: boolean): Promise<ProductWithStock[]>;
  getUnitsForProduct(productId: string): Promise<UnitOption[]>;
  upsertUnit(unit: ProductUnitInput): Promise<void>;
  archiveUnit(unitId: string, archivedAt?: number): Promise<void>;
  upsert(product: ProductInput): Promise<void>;
  softDelete(id: string, deletedAt?: number): Promise<void>;
  count(): Promise<number>;
}
