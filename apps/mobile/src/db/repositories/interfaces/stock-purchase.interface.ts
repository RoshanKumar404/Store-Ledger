export interface StockPurchaseRecord {
  id: string;
  name: string;
  quantity: string;
  amount_paise: number;
  image_uri: string | null;
  stock_movement_id?: string | null;
  note: string | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

export interface CreateStockPurchaseInput {
  name: string;
  quantity: string;
  amount_paise: number;
  image_uri?: string | null;
  stock_movement_id?: string | null;
  note?: string | null;
  created_at?: number;
}

export interface UpdateStockPurchaseInput {
  name?: string;
  quantity?: string;
  amount_paise?: number;
  image_uri?: string | null;
  note?: string | null;
}

export interface PurchasedItemDetail {
  id: string;
  name: string;
  quantity: string;
  amount_paise: number;
  at: number;
}

export interface IStockPurchaseRepository {
  create(input: CreateStockPurchaseInput): Promise<StockPurchaseRecord>;
  update(id: string, input: UpdateStockPurchaseInput): Promise<StockPurchaseRecord | null>;
  delete(id: string): Promise<boolean>;
  findById(id: string): Promise<StockPurchaseRecord | null>;
  list(options?: { limit?: number; offset?: number; startDate?: number; endDate?: number }): Promise<StockPurchaseRecord[]>;
  getTotalPurchasesPaise(startDate: number, endDate: number): Promise<number>;
  getPurchaseStatsBetween(startDate: number, endDate: number): Promise<{ items_count: number; total_paise: number }>;
  listPurchasedItemsBetween(startDate: number, endDate: number): Promise<PurchasedItemDetail[]>;
}
