import { AppDatabase } from '../db/database';
import { generateUuid } from '../db/utils/id-generator';
import {
  RecordPaymentPayloadSchema,
  type RecordPaymentPayload,
} from '@kirana/shared';
import type { LedgerEntryRow } from '../db/repositories/interfaces/ledger.interface';

export interface RecordPaymentInput {
  customerId: string;
  amountPaise: number;
  refId?: string | null;
  createdBy?: string;
  at?: number;
}

export interface RecordPaymentResult {
  entryId: string;
  opId: string;
  newBalancePaise: number;
}

export interface LedgerEntryWithRunningBalance extends LedgerEntryRow {
  runningBalancePaise: number;
}

/**
 * LedgerService
 *
 * Manages customer credit (udhaar) ledger operations, payment recording (§FE-09),
 * running transaction history, and balance reconciliation (§4).
 *
 * Invariant (§4, §FE-09):
 * Balance is always derived dynamically via SUM(delta_paise) from ledger_entry rows.
 * Recording a payment atomically records a negative delta_paise and enqueues RECORD_PAYMENT outbox op.
 */
export class LedgerService {
  constructor(private db: AppDatabase) {}

  /**
   * Records a payment received from a customer towards their Udhaar balance atomically.
   */
  async recordPayment(input: RecordPaymentInput): Promise<RecordPaymentResult> {
    if (!input.amountPaise || input.amountPaise <= 0) {
      throw new Error('Payment amount must be greater than zero');
    }

    const entryId = generateUuid();
    const opId = generateUuid();
    const recordedAt = input.at ?? Date.now();
    const createdBy = input.createdBy || 'owner';

    // 1. Validate payload against shared contract schema
    const payload: RecordPaymentPayload = RecordPaymentPayloadSchema.parse({
      id: entryId,
      customer_id: input.customerId,
      amount_paise: input.amountPaise,
      ref_id: input.refId?.trim() || null,
      at: recordedAt,
    });

    // 2. Commit negative ledger delta and RECORD_PAYMENT outbox op inside exclusive transaction
    await this.db.withExclusiveTransaction(async (txDb) => {
      await txDb.ledger.recordEntry({
        id: payload.id,
        customer_id: payload.customer_id,
        created_by: createdBy,
        delta_paise: -payload.amount_paise, // Payments reduce customer debt
        reason: 'PAYMENT',
        ref_id: payload.ref_id,
        at: payload.at,
      });

      await txDb.outbox.enqueue({
        op_id: opId,
        type: 'RECORD_PAYMENT',
        payload,
      });
    });

    const newBalancePaise = await this.db.ledger.getCustomerBalancePaise(input.customerId);

    return {
      entryId,
      opId,
      newBalancePaise,
    };
  }

  /**
   * Resolves current derived udhaar balance in paise for a customer.
   */
  async getCustomerBalancePaise(customerId: string): Promise<number> {
    return await this.db.ledger.getCustomerBalancePaise(customerId);
  }

  /**
   * Retrieves chronological ledger entry history with calculated running balance.
   */
  async getCustomerLedgerWithRunningBalance(
    customerId: string,
    limit: number = 100,
  ): Promise<LedgerEntryWithRunningBalance[]> {
    const rawEntries = await this.db.ledger.getEntriesForCustomer(customerId, limit);

    // Sort ascending by timestamp to calculate forward running balance accurately
    const ascending = [...rawEntries].sort((a, b) => a.at - b.at);

    let runningSum = 0;
    const withRunningBalances: LedgerEntryWithRunningBalance[] = [];

    for (const entry of ascending) {
      runningSum += entry.delta_paise;
      withRunningBalances.push({
        ...entry,
        runningBalancePaise: runningSum,
      });
    }

    // Return descending (most recent first) for UI display
    return withRunningBalances.reverse();
  }
}
