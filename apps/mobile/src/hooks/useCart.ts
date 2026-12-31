import { useState, useCallback, useMemo } from 'react';
import {
  calculateLineTotal,
  calculateSaleTotal,
  toBaseMilli,
  type UnitOption,
} from '@kirana/shared';
import type { ProductWithStock } from '../db/repositories/interfaces/product.interface';

export interface CartItem {
  key: string; // `${productId}:${unitId ?? 'base'}`
  productId: string;
  unitId: string | null;
  unitName: string;
  unitFactorMilli: number;
  baseUnit: string;
  name: string;
  unit: string;
  unitPricePaise: number;
  qtyMilli: number;
  stockMilli: number;
  lineTotalPaise: number;
  baseQtyMilli: number;
}

export interface UseCartResult {
  items: CartItem[];
  itemCount: number;
  totalPaise: number;
  totalRupees: string;
  addItem: (product: ProductWithStock, qtyMilli?: number, unit?: UnitOption) => void;
  updateItemQty: (keyOrProductId: string, newQtyMilli: number) => void;
  updateItemPrice: (keyOrProductId: string, newUnitPricePaise: number) => void;
  incrementQty: (keyOrProductId: string, stepMilli?: number) => void;
  decrementQty: (keyOrProductId: string, stepMilli?: number) => void;
  switchItemUnit: (key: string, nextUnit: UnitOption) => void;
  removeItem: (keyOrProductId: string) => void;
  clearCart: () => void;
  baseQtyForProduct: (productId: string) => number;
}

function matchesItem(item: CartItem, keyOrProductId: string): boolean {
  return item.key === keyOrProductId || item.productId === keyOrProductId;
}

/**
 * useCart Hook (§FE-06, v3.2 Multi-Unit)
 *
 * Keys cart lines by `${productId}:${unitId ?? 'base'}` so a customer can buy
 * both 1 Box and 12 Pcs on the same bill without collision, while tracking
 * exact baseQtyMilli per line for stock validation.
 */
export function useCart(): UseCartResult {
  const [items, setItems] = useState<CartItem[]>([]);

  const addItem = useCallback(
    (product: ProductWithStock, qtyMilli?: number, unit?: UnitOption) => {
      const resolvedUnit: UnitOption = unit ?? {
        id: null,
        name: product.unit,
        factorMilli: 1000,
        pricePaise: product.price_paise,
      };
      const lineKey = `${product.id}:${resolvedUnit.id ?? 'base'}`;

      setItems((prev) => {
        const existingIndex = prev.findIndex((i) => i.key === lineKey);
        const step = qtyMilli ?? 1000;

        if (existingIndex >= 0) {
          const existing = prev[existingIndex]!;
          const newQty = existing.qtyMilli + step;
          const newBase = toBaseMilli(newQty, existing.unitFactorMilli);
          const newLineTotal = calculateLineTotal(newQty, existing.unitPricePaise);

          const updated = [...prev];
          updated[existingIndex] = {
            ...existing,
            qtyMilli: newQty,
            baseQtyMilli: newBase,
            lineTotalPaise: newLineTotal,
          };
          return updated;
        }

        const initialBase = toBaseMilli(step, resolvedUnit.factorMilli);
        const initialLineTotal = calculateLineTotal(step, resolvedUnit.pricePaise);

        return [
          ...prev,
          {
            key: lineKey,
            productId: product.id,
            unitId: resolvedUnit.id,
            unitName: resolvedUnit.name,
            unitFactorMilli: resolvedUnit.factorMilli,
            baseUnit: product.unit,
            name: product.name,
            unit: resolvedUnit.name,
            unitPricePaise: resolvedUnit.pricePaise,
            qtyMilli: step,
            stockMilli: product.stock_milli,
            lineTotalPaise: initialLineTotal,
            baseQtyMilli: initialBase,
          },
        ];
      });
    },
    [],
  );

  const updateItemQty = useCallback((keyOrProductId: string, newQtyMilli: number) => {
    setItems((prev) => {
      if (newQtyMilli <= 0) {
        return prev.filter((i) => !matchesItem(i, keyOrProductId));
      }
      return prev.map((item) => {
        if (item.key === keyOrProductId || item.productId === keyOrProductId) {
          const newBase = toBaseMilli(newQtyMilli, item.unitFactorMilli);
          return {
            ...item,
            qtyMilli: newQtyMilli,
            baseQtyMilli: newBase,
            lineTotalPaise: calculateLineTotal(newQtyMilli, item.unitPricePaise),
          };
        }
        return item;
      });
    });
  }, []);

  const updateItemPrice = useCallback((keyOrProductId: string, newUnitPricePaise: number) => {
    const safePrice = Math.max(0, Math.round(newUnitPricePaise));
    setItems((prev) =>
      prev.map((item) => {
        if (item.key === keyOrProductId || item.productId === keyOrProductId) {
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

  const incrementQty = useCallback((keyOrProductId: string, stepMilli?: number) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.key === keyOrProductId || item.productId === keyOrProductId) {
          const delta = stepMilli ?? 1000;
          const newQty = item.qtyMilli + delta;
          const newBase = toBaseMilli(newQty, item.unitFactorMilli);
          return {
            ...item,
            qtyMilli: newQty,
            baseQtyMilli: newBase,
            lineTotalPaise: calculateLineTotal(newQty, item.unitPricePaise),
          };
        }
        return item;
      }),
    );
  }, []);

  const decrementQty = useCallback((keyOrProductId: string, stepMilli?: number) => {
    setItems((prev) => {
      const existing = prev.find((i) => matchesItem(i, keyOrProductId));
      if (!existing) return prev;

      const delta = stepMilli ?? 1000;
      const newQty = existing.qtyMilli - delta;

      if (newQty <= 0) {
        return prev.filter((i) => i.key !== existing.key);
      }

      return prev.map((item) => {
        if (item.key === existing.key) {
          const newBase = toBaseMilli(newQty, item.unitFactorMilli);
          return {
            ...item,
            qtyMilli: newQty,
            baseQtyMilli: newBase,
            lineTotalPaise: calculateLineTotal(newQty, item.unitPricePaise),
          };
        }
        return item;
      });
    });
  }, []);

  const switchItemUnit = useCallback((key: string, nextUnit: UnitOption) => {
    setItems((prev) => {
      const current = prev.find((i) => i.key === key);
      if (!current) return prev;
      const nextKey = `${current.productId}:${nextUnit.id ?? 'base'}`;
      if (nextKey === current.key) return prev;

      const existingTargetIdx = prev.findIndex((i) => i.key === nextKey);
      if (existingTargetIdx >= 0) {
        const target = prev[existingTargetIdx]!;
        const mergedQty = target.qtyMilli + current.qtyMilli;
        const mergedBase = toBaseMilli(mergedQty, target.unitFactorMilli, target.baseUnit);
        const mergedTotal = calculateLineTotal(mergedQty, target.unitPricePaise);
        return prev
          .filter((i) => i.key !== key)
          .map((i) =>
            i.key === nextKey
              ? { ...i, qtyMilli: mergedQty, baseQtyMilli: mergedBase, lineTotalPaise: mergedTotal }
              : i,
          );
      }

      const nextBase = toBaseMilli(current.qtyMilli, nextUnit.factorMilli, current.baseUnit);
      const nextTotal = calculateLineTotal(current.qtyMilli, nextUnit.pricePaise);
      return prev.map((i) =>
        i.key === key
          ? {
              ...i,
              key: nextKey,
              unitId: nextUnit.id,
              unitName: nextUnit.name,
              unit: nextUnit.name,
              unitFactorMilli: nextUnit.factorMilli,
              unitPricePaise: nextUnit.pricePaise,
              baseQtyMilli: nextBase,
              lineTotalPaise: nextTotal,
            }
          : i,
      );
    });
  }, []);

  const removeItem = useCallback((keyOrProductId: string) => {
    setItems((prev) => prev.filter((i) => !matchesItem(i, keyOrProductId)));
  }, []);

  const clearCart = useCallback(() => {
    setItems([]);
  }, []);

  const baseQtyForProduct = useCallback(
    (productId: string) =>
      items.reduce((sum, item) => (item.productId === productId ? sum + item.baseQtyMilli : sum), 0),
    [items],
  );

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
    switchItemUnit,
    removeItem,
    clearCart,
    baseQtyForProduct,
  };
}
