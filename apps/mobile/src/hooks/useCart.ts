import { useState, useCallback, useMemo } from 'react';
import { calculateLineTotal, calculateSaleTotal } from '@kirana/shared';
import type { ProductWithStock } from '../db/repositories/interfaces/product.interface';

export interface CartItem {
  productId: string;
  name: string;
  unit: 'pc' | 'kg' | 'l';
  unitPricePaise: number;
  qtyMilli: number;
  stockMilli: number;
  lineTotalPaise: number;
}

export interface UseCartResult {
  items: CartItem[];
  itemCount: number;
  totalPaise: number;
  totalRupees: string;
  addItem: (product: ProductWithStock, qtyMilli?: number) => void;
  updateItemQty: (productId: string, newQtyMilli: number) => void;
  updateItemPrice: (productId: string, newUnitPricePaise: number) => void;
  incrementQty: (productId: string, stepMilli?: number) => void;
  decrementQty: (productId: string, stepMilli?: number) => void;
  removeItem: (productId: string) => void;
  clearCart: () => void;
}

/**
 * useCart Hook (§FE-06)
 *
 * Implements:
 * - Round-half-up paise arithmetic for line items: floor((qtyMilli * pricePaise + 500) / 1000)
 * - Integer milli-unit quantities (e.g. 250 for 0.250 kg)
 * - Exact mathematical summation of line totals
 * - High-speed memoized handlers
 */
export function useCart(): UseCartResult {
  const [items, setItems] = useState<CartItem[]>([]);

  const addItem = useCallback((product: ProductWithStock, qtyMilli?: number) => {
    setItems((prev) => {
      const existingIndex = prev.findIndex((i) => i.productId === product.id);
      const defaultStep = product.unit === 'pc' ? 1000 : (qtyMilli ?? 1000);

      if (existingIndex >= 0) {
        const existing = prev[existingIndex]!;
        const delta = qtyMilli ?? (product.unit === 'pc' ? 1000 : 250);
        const newQty = existing.qtyMilli + delta;
        const newLineTotal = calculateLineTotal(newQty, existing.unitPricePaise);

        const updated = [...prev];
        updated[existingIndex] = {
          ...existing,
          qtyMilli: newQty,
          lineTotalPaise: newLineTotal,
        };
        return updated;
      }

      const initialQty = qtyMilli ?? defaultStep;
      const initialLineTotal = calculateLineTotal(initialQty, product.price_paise);

      return [
        ...prev,
        {
          productId: product.id,
          name: product.name,
          unit: product.unit,
          unitPricePaise: product.price_paise,
          qtyMilli: initialQty,
          stockMilli: product.stock_milli,
          lineTotalPaise: initialLineTotal,
        },
      ];
    });
  }, []);

  const updateItemQty = useCallback((productId: string, newQtyMilli: number) => {
    setItems((prev) => {
      if (newQtyMilli <= 0) {
        return prev.filter((i) => i.productId !== productId);
      }
      return prev.map((item) => {
        if (item.productId === productId) {
          return {
            ...item,
            qtyMilli: newQtyMilli,
            lineTotalPaise: calculateLineTotal(newQtyMilli, item.unitPricePaise),
          };
        }
        return item;
      });
    });
  }, []);

  const updateItemPrice = useCallback((productId: string, newUnitPricePaise: number) => {
    const safePrice = Math.max(0, Math.round(newUnitPricePaise));
    setItems((prev) =>
      prev.map((item) => {
        if (item.productId === productId) {
          return {
            ...item,
            unitPricePaise: safePrice,
            lineTotalPaise: calculateLineTotal(item.qtyMilli, safePrice),
          };
        }
        return item;
      }),
    );
  }, []);

  const incrementQty = useCallback((productId: string, stepMilli?: number) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.productId === productId) {
          const defaultStep = item.unit === 'pc' ? 1000 : 250;
          const delta = stepMilli ?? defaultStep;
          const newQty = item.qtyMilli + delta;
          return {
            ...item,
            qtyMilli: newQty,
            lineTotalPaise: calculateLineTotal(newQty, item.unitPricePaise),
          };
        }
        return item;
      }),
    );
  }, []);

  const decrementQty = useCallback((productId: string, stepMilli?: number) => {
    setItems((prev) => {
      const existing = prev.find((i) => i.productId === productId);
      if (!existing) return prev;

      const defaultStep = existing.unit === 'pc' ? 1000 : 250;
      const delta = stepMilli ?? defaultStep;
      const newQty = existing.qtyMilli - delta;

      if (newQty <= 0) {
        return prev.filter((i) => i.productId !== productId);
      }

      return prev.map((item) => {
        if (item.productId === productId) {
          return {
            ...item,
            qtyMilli: newQty,
            lineTotalPaise: calculateLineTotal(newQty, item.unitPricePaise),
          };
        }
        return item;
      });
    });
  }, []);

  const removeItem = useCallback((productId: string) => {
    setItems((prev) => prev.filter((i) => i.productId !== productId));
  }, []);

  const clearCart = useCallback(() => {
    setItems([]);
  }, []);

  const totalPaise = useMemo(() => calculateSaleTotal(items), [items]);
  const totalRupees = useMemo(() => (totalPaise / 100).toFixed(2), [totalPaise]);
  const itemCount = items.length;

  return {
    items,
    itemCount,
    totalPaise,
    totalRupees,
    addItem,
    updateItemQty,
    updateItemPrice,
    incrementQty,
    decrementQty,
    removeItem,
    clearCart,
  };
}
