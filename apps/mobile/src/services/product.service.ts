import { AppDatabase } from '../db';
import {
  ProductCreatePayloadSchema,
  ProductPatchFieldsSchema,
  ProductPatchPayloadSchema,
  ProductDeletePayloadSchema,
  ProductUnitUpsertPayloadSchema,
  ProductUnitArchivePayloadSchema,
  OP_TYPES,
  type ProductCreatePayload,
  type ProductPatchPayload,
  type ProductDeletePayload,
} from '@kirana/shared';
import { generateUuid } from '../db/utils/id-generator';
import type { ProductWithStock } from '../db/repositories/interfaces/product.interface';

export interface CreateProductInput {
  name: string;
  unit: string;
  price_paise: number;
  low_stock_milli?: number;
  barcode?: string | null;
  initial_stock_milli?: number;
}

export interface UpdateProductFields {
  name?: string;
  price_paise?: number;
  low_stock_milli?: number;
  barcode?: string | null;
  add_stock_milli?: number;
}

/**
 * ProductService
 *
 * Implements SOLID principles:
 * - Single Responsibility: Encapsulates validation and atomic dual-write (SQLite + Outbox queue).
 * - Dependency Inversion: Depends on the AppDatabase container abstraction.
 */
export class ProductService {
  constructor(private db: AppDatabase) {}

  /**
   * Fetches products with aggregated stock counts and optional debounced search / low stock filter.
   */
  async getProducts(
    searchQuery?: string,
    lowStockOnly: boolean = false,
  ): Promise<ProductWithStock[]> {
    return await this.db.products.findAllWithStock(searchQuery, lowStockOnly);
  }

  /**
   * Creates a new product and enqueues PRODUCT_CREATE outbox operation in a single atomic transaction.
   * If initial_stock_milli > 0, also records initial purchase movement and ADD_STOCK outbox op.
   */
  async createProduct(input: CreateProductInput): Promise<string> {
    const id = generateUuid();
    const opId = generateUuid();
    const now = Date.now();

    // 1. Validate payload against shared contract schema
    const payload: ProductCreatePayload = ProductCreatePayloadSchema.parse({
      id,
      name: input.name.trim(),
      unit: input.unit,
      price_paise: input.price_paise,
      low_stock_milli: input.low_stock_milli ?? 0,
      barcode: input.barcode?.trim() || null,
    });
    if (
      ['pc', 'pkt', 'box', 'bottle'].includes(payload.unit) &&
      (input.initial_stock_milli ?? 0) % 1000 !== 0
    ) {
      throw new Error(`Opening stock must be a whole ${payload.unit} count.`);
    }

    // 2. Commit local table and outbox queue atomically in an exclusive transaction
    await this.db.withExclusiveTransaction(async (txDb) => {
      await txDb.products.upsert({
        id: payload.id,
        name: payload.name,
        unit: payload.unit,
        price_paise: payload.price_paise,
        low_stock_milli: payload.low_stock_milli,
        barcode: payload.barcode,
      });

      await txDb.outbox.enqueue({
        op_id: opId,
        type: 'PRODUCT_CREATE',
        payload,
      });

      // Record initial stock movement if opening stock was specified
      if (input.initial_stock_milli && input.initial_stock_milli > 0) {
        const movementId = generateUuid();
        const stockOpId = generateUuid();

        await txDb.stock.recordMovement({
          id: movementId,
          product_id: payload.id,
          created_by: 'owner',
          delta_milli: input.initial_stock_milli,
          reason: 'PURCHASE',
          at: now,
        });

        await txDb.outbox.enqueue({
          op_id: stockOpId,
          type: 'ADD_STOCK',
          payload: {
            id: movementId,
            product_id: payload.id,
            delta_milli: input.initial_stock_milli,
            reason: 'PURCHASE',
            at: now,
          },
        });
      }
    });

    return id;
  }

  /**
   * Adds stock quantity to an existing product and queues ADD_STOCK op atomically.
   */
  async addStock(productId: string, deltaMilli: number, reason: 'PURCHASE' = 'PURCHASE'): Promise<void> {
    const movementId = generateUuid();
    const opId = generateUuid();
    const now = Date.now();

    await this.db.withExclusiveTransaction(async (txDb) => {
      await txDb.stock.recordMovement({
        id: movementId,
        product_id: productId,
        created_by: 'owner',
        delta_milli: deltaMilli,
        reason,
        at: now,
      });

      await txDb.outbox.enqueue({
        op_id: opId,
        type: 'ADD_STOCK',
        payload: {
          id: movementId,
          product_id: productId,
          delta_milli: deltaMilli,
          reason,
          at: now,
        },
      });
    });
  }

  /**
   * Updates an existing product and enqueues PRODUCT_PATCH outbox operation with baseSeq for conflict tracking.
   */
  async updateProduct(id: string, fields: UpdateProductFields): Promise<void> {
    const opId = generateUuid();

    const hasFieldPatch =
      fields.name !== undefined ||
      fields.price_paise !== undefined ||
      fields.low_stock_milli !== undefined ||
      fields.barcode !== undefined;

    const hasStockAdd = fields.add_stock_milli !== undefined && fields.add_stock_milli > 0;

    if (!hasFieldPatch && !hasStockAdd) {
      throw new Error('Modification must contain at least one field or stock quantity to adjust');
    }

    let patchPayload: ProductPatchPayload | null = null;
    let validatedFields: Record<string, any> | null = null;

    if (hasFieldPatch) {
      validatedFields = ProductPatchFieldsSchema.parse({
        ...(fields.name !== undefined ? { name: fields.name.trim() } : {}),
        ...(fields.price_paise !== undefined ? { price_paise: fields.price_paise } : {}),
        ...(fields.low_stock_milli !== undefined ? { low_stock_milli: fields.low_stock_milli } : {}),
        ...(fields.barcode !== undefined ? { barcode: fields.barcode?.trim() || null } : {}),
      });

      const baseSeq = await this.db.syncState.getCursor();
      const deviceId = await this.db.syncState.getDeviceId();

      patchPayload = ProductPatchPayloadSchema.parse({
        id,
        baseSeq,
        deviceId,
        fields: validatedFields,
      });
    }

    // Commit local state changes and outbox queue atomically
    await this.db.withExclusiveTransaction(async (txDb) => {
      const existing = await txDb.products.findById(id);
      if (!existing) {
        throw new Error(`Product ${id} not found`);
      }
      if (
        hasStockAdd &&
        ['pc', 'pkt', 'box', 'bottle'].includes(existing.unit) &&
        fields.add_stock_milli! % 1000 !== 0
      ) {
        throw new Error(`Stock must be a whole ${existing.unit} count.`);
      }

      if (hasFieldPatch && patchPayload && validatedFields) {
        await txDb.products.upsert({
          id: existing.id,
          name: validatedFields.name ?? existing.name,
          unit: validatedFields.unit ?? existing.unit,
          price_paise: validatedFields.price_paise ?? existing.price_paise,
          low_stock_milli: validatedFields.low_stock_milli ?? existing.low_stock_milli,
          barcode: validatedFields.barcode !== undefined ? validatedFields.barcode : existing.barcode,
        });

        await txDb.outbox.enqueue({
          op_id: opId,
          type: 'PRODUCT_PATCH',
          payload: patchPayload,
        });
      }

      // If add_stock_milli is specified, record stock movement and outbox op atomically
      if (hasStockAdd && fields.add_stock_milli) {
        const movementId = generateUuid();
        const stockOpId = generateUuid();
        const now = Date.now();

        await txDb.stock.recordMovement({
          id: movementId,
          product_id: id,
          created_by: 'owner',
          delta_milli: fields.add_stock_milli,
          reason: 'PURCHASE',
          at: now,
        });

        await txDb.outbox.enqueue({
          op_id: stockOpId,
          type: 'ADD_STOCK',
          payload: {
            id: movementId,
            product_id: id,
            delta_milli: fields.add_stock_milli,
            reason: 'PURCHASE',
            at: now,
          },
        });
      }
    });
  }

  /**
   * Soft deletes a product and enqueues PRODUCT_DELETE outbox operation atomically.
   */
  async deleteProduct(id: string): Promise<void> {
    const opId = generateUuid();
    const now = Date.now();

    const payload: ProductDeletePayload = ProductDeletePayloadSchema.parse({ id });

    await this.db.withExclusiveTransaction(async (txDb) => {
      await txDb.products.softDelete(id, now);

      await txDb.outbox.enqueue({
        op_id: opId,
        type: 'PRODUCT_DELETE',
        payload,
      });
    });
  }

  /**
   * Seeds realistic sample Kirana inventory items with opening stock
   */
  async seedSampleProducts(): Promise<void> {
    const samples: CreateProductInput[] = [
      {
        name: 'Tata Salt 1kg',
        unit: 'kg',
        price_paise: 2800,
        low_stock_milli: 10000,
        initial_stock_milli: 50000, // 50 kg
        barcode: '8901234567890',
      },
      {
        name: 'Parle-G Gold 100g',
        unit: 'pc',
        price_paise: 1000,
        low_stock_milli: 20000,
        initial_stock_milli: 120000, // 120 packets
        barcode: '8901719101010',
      },
      {
        name: 'Fortune Sunflower Oil 1L',
        unit: 'l',
        price_paise: 14500,
        low_stock_milli: 5000,
        initial_stock_milli: 24000, // 24 litres
        barcode: '8906007280011',
      },
      {
        name: 'Aashirvaad Shudh Chakki Atta 5kg',
        unit: 'kg',
        price_paise: 24500,
        low_stock_milli: 15000,
        initial_stock_milli: 40000, // 40 kg
        barcode: '8901030384812',
      },
      {
        name: 'Maggi 2-Minute Masala Noodles 70g',
        unit: 'pc',
        price_paise: 1400,
        low_stock_milli: 24000,
        initial_stock_milli: 96000, // 96 packets
        barcode: '8901058851419',
      },
    ];

    for (const sample of samples) {
      await this.createProduct(sample);
    }
  }

  async upsertProductUnit(input: {
    id?: string;
    productId: string;
    name: string;
    factorMilli: number;
    pricePaise: number;
    barcode?: string | null;
  }): Promise<string> {
    const unitId = input.id ?? generateUuid();
    const opId = generateUuid();
    const payload = ProductUnitUpsertPayloadSchema.parse({
      id: unitId,
      product_id: input.productId,
      name: input.name.trim(),
      factor_milli: input.factorMilli,
      price_paise: input.pricePaise,
      barcode: input.barcode?.trim() || null,
    });

    await this.db.withExclusiveTransaction(async (txDb) => {
      await txDb.products.upsertUnit({
        id: payload.id,
        product_id: payload.product_id,
        name: payload.name,
        factor_milli: payload.factor_milli,
        price_paise: payload.price_paise,
        barcode: payload.barcode ?? null,
      });
      await txDb.outbox.enqueue({
        op_id: opId,
        type: OP_TYPES.PRODUCT_UNIT_UPSERT,
        payload,
      });
    });

    return unitId;
  }

  async archiveProductUnit(unitId: string): Promise<void> {
    const opId = generateUuid();
    const archivedAt = Date.now();
    const payload = ProductUnitArchivePayloadSchema.parse({
      id: unitId,
      archived_at: archivedAt,
    });

    await this.db.withExclusiveTransaction(async (txDb) => {
      await txDb.products.archiveUnit(unitId, archivedAt);
      await txDb.outbox.enqueue({
        op_id: opId,
        type: OP_TYPES.PRODUCT_UNIT_ARCHIVE,
        payload,
      });
    });
  }
}
