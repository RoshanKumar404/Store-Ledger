import { AppDatabase } from '../db';
import type { ProductWithStock } from '../db/repositories/interfaces/product.interface';
import type { CheckoutInput, CheckoutResult } from '../db/repositories/interfaces/sale.interface';

/**
 * PosService
 *
 * Implements SOLID principles:
 * - Single Responsibility: Encapsulates POS product queries, frequent items resolution, and checkout coordination.
 * - Dependency Inversion: Depends on the AppDatabase container abstraction.
 */
export class PosService {
  constructor(private db: AppDatabase) {}

  /**
   * Retrieves products for POS search with debounced text or barcode query.
   */
  async searchProducts(query?: string): Promise<ProductWithStock[]> {
    return await this.db.products.findAllWithStock(query);
  }

  /**
   * Computes frequent items from local SQLite sales records (§FE-06).
   * If local sales history is sparse, supplements with top catalog products.
   */
  async getFrequentProducts(limit: number = 8): Promise<ProductWithStock[]> {
    const frequentIds = await this.db.sales.getFrequentProductIds(limit);
    const allProducts = await this.db.products.findAllWithStock();

    if (allProducts.length === 0) {
      return [];
    }

    const productMap = new Map<string, ProductWithStock>();
    for (const p of allProducts) {
      productMap.set(p.id, p);
    }

    const result: ProductWithStock[] = [];
    const addedIds = new Set<string>();

    // 1. Add products sorted by actual local transaction frequency
    for (const id of frequentIds) {
      const prod = productMap.get(id);
      if (prod) {
        result.push(prod);
        addedIds.add(id);
      }
    }

    // 2. If fewer than limit, supplement with catalog items
    if (result.length < limit) {
      for (const p of allProducts) {
        if (!addedIds.has(p.id)) {
          result.push(p);
          addedIds.add(p.id);
          if (result.length >= limit) break;
        }
      }
    }

    return result;
  }

  /**
   * Delegates checkout to the atomic sale repository transaction.
   */
  async executeCheckout(input: CheckoutInput): Promise<CheckoutResult> {
    return await this.db.sales.executeCheckout(input);
  }
}
