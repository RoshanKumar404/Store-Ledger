import { useState, useEffect, useCallback, useRef } from 'react';
import { getDatabase, AppDatabase } from '../db';
import { ProductService, CreateProductInput, UpdateProductFields } from '../services/product.service';
import { subscribeToSyncUpdates } from '../services/sync.service';
import type { ProductWithStock } from '../db/repositories/interfaces/product.interface';

export interface UseProductsResult {
  products: ProductWithStock[];
  loading: boolean;
  error: string | null;
  searchQuery: string;
  lowStockOnly: boolean;
  setSearchQuery: (query: string) => void;
  setLowStockOnly: (lowStockOnly: boolean) => void;
  refresh: () => Promise<void>;
  createProduct: (input: CreateProductInput) => Promise<string>;
  updateProduct: (id: string, fields: UpdateProductFields) => Promise<void>;
  deleteProduct: (id: string) => Promise<void>;
  addStock: (productId: string, deltaMilli: number) => Promise<void>;
  seedSampleProducts: () => Promise<void>;
}

/**
 * useProducts Hook
 *
 * Implements:
 * - 150ms debounced search query filter (§FE-04)
 * - Low-stock toggle filter
 * - High-speed memoized refresh callback
 */
export function useProducts(): UseProductsResult {
  const [products, setProducts] = useState<ProductWithStock[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [lowStockOnly, setLowStockOnly] = useState<boolean>(false);

  const serviceRef = useRef<ProductService | null>(null);
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);

  const initService = useCallback(async (): Promise<ProductService> => {
    const db: AppDatabase = await getDatabase();
    serviceRef.current = new ProductService(db);
    return serviceRef.current;
  }, []);

  const loadData = useCallback(
    async (query: string, lowStock: boolean) => {
      try {
        setError(null);
        const service = await initService();
        const data = await service.getProducts(query, lowStock);
        setProducts(data);
      } catch (err: any) {
        setError(err?.message || 'Failed to fetch products');
      } finally {
        setLoading(false);
      }
    },
    [initService],
  );

  // 150ms debounced search effect (§FE-04 specification requirement)
  useEffect(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(() => {
      loadData(searchQuery, lowStockOnly);
    }, 150);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [searchQuery, lowStockOnly, loadData]);

  const refresh = useCallback(async () => {
    await loadData(searchQuery, lowStockOnly);
  }, [loadData, searchQuery, lowStockOnly]);

  useEffect(() => {
    return subscribeToSyncUpdates(() => {
      refresh();
    });
  }, [refresh]);

  const createProduct = useCallback(
    async (input: CreateProductInput): Promise<string> => {
      const service = await initService();
      const id = await service.createProduct(input);
      await refresh();
      return id;
    },
    [initService, refresh],
  );

  const updateProduct = useCallback(
    async (id: string, fields: UpdateProductFields): Promise<void> => {
      const service = await initService();
      await service.updateProduct(id, fields);
      await refresh();
    },
    [initService, refresh],
  );

  const deleteProduct = useCallback(
    async (id: string): Promise<void> => {
      const service = await initService();
      await service.deleteProduct(id);
      await refresh();
    },
    [initService, refresh],
  );

  const addStock = useCallback(
    async (productId: string, deltaMilli: number): Promise<void> => {
      const service = await initService();
      await service.addStock(productId, deltaMilli);
      await refresh();
    },
    [initService, refresh],
  );

  const seedSampleProducts = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      const service = await initService();
      await service.seedSampleProducts();
      await refresh();
    } catch (err: any) {
      setError(err?.message || 'Failed to seed sample products');
    } finally {
      setLoading(false);
    }
  }, [initService, refresh]);

  return {
    products,
    loading,
    error,
    searchQuery,
    lowStockOnly,
    setSearchQuery,
    setLowStockOnly,
    refresh,
    createProduct,
    updateProduct,
    deleteProduct,
    addStock,
    seedSampleProducts,
  };
}
