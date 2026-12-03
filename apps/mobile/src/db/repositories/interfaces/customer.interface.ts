export interface CustomerRow {
  id: string;
  customer_no?: string | null;
  name: string;
  phone: string | null;
  deleted_at: number | null;
}

export interface CustomerWithBalance extends CustomerRow {
  owed_paise: number;
}

export interface CustomerInput {
  id: string;
  customer_no?: string | null;
  name: string;
  phone?: string | null;
  deleted_at?: number | null;
}

export interface ICustomerRepository {
  findById(id: string): Promise<CustomerRow | null>;
  findByPhoneMatch(phone: string): Promise<CustomerRow[]>;
  findAllWithBalance(searchQuery?: string): Promise<CustomerWithBalance[]>;
  upsert(customer: CustomerInput): Promise<void>;
  softDelete(id: string, deletedAt?: number): Promise<void>;
  count(): Promise<number>;
}
