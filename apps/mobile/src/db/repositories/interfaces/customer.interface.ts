export interface CustomerRow {
  id: string;
  name: string;
  phone: string | null;
  deleted_at: number | null;
}

export interface CustomerWithBalance extends CustomerRow {
  owed_paise: number;
}

export interface CustomerInput {
  id: string;
  name: string;
  phone?: string | null;
  deleted_at?: number | null;
}

export interface ICustomerRepository {
  findById(id: string): Promise<CustomerRow | null>;
  findAllWithBalance(searchQuery?: string): Promise<CustomerWithBalance[]>;
  upsert(customer: CustomerInput): Promise<void>;
  softDelete(id: string, deletedAt?: number): Promise<void>;
  count(): Promise<number>;
}
