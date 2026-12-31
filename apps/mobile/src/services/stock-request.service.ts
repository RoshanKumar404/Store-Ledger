import { AppDatabase } from '../db/database';
import { generateUuid } from '../db/utils/id-generator';
import {
  OP_TYPES,
  StockRequestCreatePayloadSchema,
  StockRequestDecidePayloadSchema,
  type ReviewDecision,
  type StockRequestReason,
  type StockRequestStatus,
} from '@kirana/shared';
import type { StockRequestRow } from '../db/repositories/interfaces/stock-request.interface';

export interface SubmitStockRequestInput {
  productId: string;
  productName?: string | null;
  productUnit?: string | null;
  requestedBy: string;
  requestedByName?: string | null;
  deltaMilli: number;
  reason: StockRequestReason;
  note?: string | null;
  entryUnitId?: string | null;
  entryUnitName?: string | null;
  entryFactorMilli?: number;
  entryQtyMilli?: number;
}

export interface DecideStockRequestServiceInput {
  request: StockRequestRow;
  decision: ReviewDecision;
  reviewedBy: string;
  reviewNote?: string | null;
}

/**
 * StockRequestService
 *
 * Coordinates employee stock change requests and owner/manager approvals.
 * Live sellable stock is only mutated when the owner approves a request.
 */
export class StockRequestService {
  constructor(private db: AppDatabase) {}

  async submitRequest(input: SubmitStockRequestInput): Promise<StockRequestRow> {
    if (!input.deltaMilli || input.deltaMilli === 0) {
      throw new Error('Stock request quantity change cannot be zero');
    }

    const requestId = generateUuid();
    const opId = generateUuid();
    const requestedAt = Date.now();

    const payload = StockRequestCreatePayloadSchema.parse({
      id: requestId,
      product_id: input.productId,
      delta_milli: input.deltaMilli,
      reason: input.reason,
      note: input.note?.trim() || null,
      requested_at: requestedAt,
      ...(input.entryQtyMilli !== undefined && input.entryFactorMilli !== undefined
        ? {
            entry_unit_id: input.entryUnitId ?? null,
            entry_unit_name: input.entryUnitName ?? null,
            entry_factor_milli: input.entryFactorMilli,
            entry_qty_milli: input.entryQtyMilli,
          }
        : {}),
    });

    let created!: StockRequestRow;

    await this.db.withExclusiveTransaction(async (txDb) => {
      created = await txDb.stockRequests.create({
        id: payload.id,
        productId: payload.product_id,
        productName: input.productName ?? null,
        productUnit: input.productUnit ?? null,
        requestedBy: input.requestedBy,
        requestedByName: input.requestedByName ?? null,
        deltaMilli: payload.delta_milli,
        reason: payload.reason,
        note: payload.note ?? null,
        requestedAt: payload.requested_at,
        entryUnitId: input.entryUnitId ?? null,
        entryUnitName: input.entryUnitName ?? null,
        entryFactorMilli: input.entryFactorMilli ?? null,
        entryQtyMilli: input.entryQtyMilli ?? null,
      });

      await txDb.outbox.enqueue({
        op_id: opId,
        type: OP_TYPES.STOCK_REQUEST_CREATE,
        payload,
      });
    });

    return created;
  }

  async decideRequest(input: DecideStockRequestServiceInput): Promise<void> {
    const opId = generateUuid();
    const reviewedAt = Date.now();
    const movementId = input.decision === 'APPROVED' ? generateUuid() : undefined;

    const payload = StockRequestDecidePayloadSchema.parse({
      request_id: input.request.id,
      decision: input.decision,
      movement_id: movementId,
      review_note: input.reviewNote?.trim() || null,
      reviewed_at: reviewedAt,
    });

    await this.db.withExclusiveTransaction(async (txDb) => {
      await txDb.stockRequests.markDecided({
        requestId: input.request.id,
        decision: input.decision,
        reviewedBy: input.reviewedBy,
        movementId,
        reviewNote: payload.review_note ?? null,
        reviewedAt,
      });

      if (input.decision === 'APPROVED' && movementId) {
        const mappedReason =
          input.request.reason === 'PURCHASE' || input.request.reason === 'COUNT'
            ? input.request.reason
            : 'ADJUSTMENT';

        await txDb.stock.recordMovement({
          id: movementId,
          product_id: input.request.product_id,
          created_by: input.reviewedBy,
          delta_milli: input.request.delta_milli,
          reason: mappedReason,
          ref_id: input.request.id,
          at: reviewedAt,
        });
      }

      await txDb.outbox.enqueue({
        op_id: opId,
        type: OP_TYPES.STOCK_REQUEST_DECIDE,
        payload,
      });
    });
  }

  async listRequests(status?: StockRequestStatus): Promise<StockRequestRow[]> {
    return await this.db.stockRequests.list(status);
  }

  async getPendingCount(): Promise<number> {
    return await this.db.stockRequests.countPending();
  }
}
