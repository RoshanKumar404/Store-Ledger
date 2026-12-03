export type ExpenseCategory =
  | 'GODOWN'
  | 'STAFF_SALARY'
  | 'RENT'
  | 'ELECTRICITY'
  | 'TRANSPORT'
  | 'TEA_FOOD'
  | 'OTHER';

export interface ExpenseRecord {
  id: string;
  category: ExpenseCategory;
  title: string;
  amount_paise: number;
  payment_mode: 'CASH' | 'UPI' | 'BANK';
  note: string | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

export interface CreateExpenseInput {
  category: ExpenseCategory;
  title: string;
  amount_paise: number;
  payment_mode?: 'CASH' | 'UPI' | 'BANK';
  note?: string | null;
  created_at?: number;
}

export interface UpdateExpenseInput {
  category?: ExpenseCategory;
  title?: string;
  amount_paise?: number;
  payment_mode?: 'CASH' | 'UPI' | 'BANK';
  note?: string | null;
}

export interface IExpenseRepository {
  create(input: CreateExpenseInput): Promise<ExpenseRecord>;
  update(id: string, input: UpdateExpenseInput): Promise<ExpenseRecord | null>;
  delete(id: string): Promise<boolean>;
  findById(id: string): Promise<ExpenseRecord | null>;
  list(options?: { limit?: number; offset?: number; startDate?: number; endDate?: number }): Promise<ExpenseRecord[]>;
  getPendingReviews(limit?: number): Promise<ExpenseRecord[]>;
  reviewExpense(expenseId: string, decision: 'APPROVED' | 'REJECTED', reviewerId: string, note?: string): Promise<void>;
  getTotalExpensesPaise(startDate: number, endDate: number): Promise<number>;
}
