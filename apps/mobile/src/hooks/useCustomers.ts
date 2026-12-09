import { useState, useEffect, useCallback, useRef } from 'react';
import { getDatabase, AppDatabase } from '../db';
import { CustomerService, CreateCustomerInput, UpdateCustomerFields } from '../services/customer.service';
import { subscribeToSyncUpdates } from '../services/sync.service';
import type { CustomerWithBalance } from '../db/repositories/interfaces/customer.interface';

export interface UseCustomersResult {
  customers: CustomerWithBalance[];
  loading: boolean;
  error: string | null;
  searchQuery: string;
  totalOwedPaise: number;
  setSearchQuery: (query: string) => void;
  refresh: () => Promise<void>;
  createCustomer: (input: CreateCustomerInput) => Promise<string>;
  updateCustomer: (id: string, fields: UpdateCustomerFields) => Promise<void>;
  deleteCustomer: (id: string) => Promise<void>;
  seedSampleCustomers: () => Promise<void>;
}

/**
 * useCustomers Hook
 *
 * Implements:
 * - 150ms debounced search query filter (§FE-05)
 * - Derived total Udhaar calculation
 * - High-speed memoized handlers
 */
export function useCustomers(): UseCustomersResult {
  const [customers, setCustomers] = useState<CustomerWithBalance[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');

  const serviceRef = useRef<CustomerService | null>(null);
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);

  const initService = useCallback(async (): Promise<CustomerService> => {
    const db: AppDatabase = await getDatabase();
    serviceRef.current = new CustomerService(db);
    return serviceRef.current;
  }, []);

  const loadData = useCallback(
    async (query: string) => {
      try {
        setError(null);
        const service = await initService();
        const data = await service.getCustomers(query);
        setCustomers(data);
      } catch (err: any) {
        setError(err?.message || 'Failed to fetch customers');
      } finally {
        setLoading(false);
      }
    },
    [initService],
  );

  // 150ms debounced search effect
  useEffect(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(() => {
      loadData(searchQuery);
    }, 150);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [searchQuery, loadData]);

  const refresh = useCallback(async () => {
    await loadData(searchQuery);
  }, [loadData, searchQuery]);

  useEffect(() => {
    return subscribeToSyncUpdates(() => {
      refresh();
    });
  }, [refresh]);

  const createCustomer = useCallback(
    async (input: CreateCustomerInput): Promise<string> => {
      const service = await initService();
      const id = await service.createCustomer(input);
      await refresh();
      return id;
    },
    [initService, refresh],
  );

  const updateCustomer = useCallback(
    async (id: string, fields: UpdateCustomerFields): Promise<void> => {
      const service = await initService();
      await service.updateCustomer(id, fields);
      await refresh();
    },
    [initService, refresh],
  );

  const deleteCustomer = useCallback(
    async (id: string): Promise<void> => {
      const service = await initService();
      await service.deleteCustomer(id);
      await refresh();
    },
    [initService, refresh],
  );

  const seedSampleCustomers = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      const service = await initService();
      await service.seedSampleCustomers();
      await refresh();
    } catch (err: any) {
      setError(err?.message || 'Failed to seed sample customers');
    } finally {
      setLoading(false);
    }
  }, [initService, refresh]);

  const totalOwedPaise = customers.reduce((sum, c) => sum + c.owed_paise, 0);

  return {
    customers,
    loading,
    error,
    searchQuery,
    totalOwedPaise,
    setSearchQuery,
    refresh,
    createCustomer,
    updateCustomer,
    deleteCustomer,
    seedSampleCustomers,
  };
}
