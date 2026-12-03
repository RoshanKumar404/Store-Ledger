import { AppDatabase } from '../db';
import {
  CustomerCreatePayloadSchema,
  CustomerPatchFieldsSchema,
  CustomerPatchPayloadSchema,
  CustomerDeletePayloadSchema,
  type CustomerCreatePayload,
  type CustomerPatchPayload,
  type CustomerDeletePayload,
} from '@kirana/shared';
import { generateUuid } from '../db/utils/id-generator';
import type { CustomerWithBalance } from '../db/repositories/interfaces/customer.interface';

export interface CreateCustomerInput {
  name: string;
  phone?: string | null;
}

export interface UpdateCustomerFields {
  name?: string;
  phone?: string | null;
}

export interface DuplicateCustomerGroup {
  phone: string;
  customers: CustomerWithBalance[];
}

/**
 * Groups non-deleted customers sharing an identical non-empty phone (§FE-48).
 */
export function groupDuplicateCustomersByPhone(
  customers: CustomerWithBalance[],
): DuplicateCustomerGroup[] {
  const byPhone = new Map<string, CustomerWithBalance[]>();
  for (const c of customers) {
    const phone = c.phone?.trim();
    if (!phone) continue;
    const list = byPhone.get(phone);
    if (list) list.push(c);
    else byPhone.set(phone, [c]);
  }
  const groups: DuplicateCustomerGroup[] = [];
  for (const [phone, list] of byPhone.entries()) {
    if (list.length >= 2) {
      groups.push({ phone, customers: list });
    }
  }
  return groups;
}

/**
 * CustomerService
 *
 * Implements SOLID principles:
 * - Single Responsibility: Encapsulates validation and atomic dual-write (SQLite + Outbox queue).
 * - Dependency Inversion: Depends on the AppDatabase container abstraction.
 */
export class CustomerService {
  constructor(private db: AppDatabase) {}

  /**
   * Fetches customers with dynamically aggregated udhaar balances and optional search filter.
   */
  async getCustomers(searchQuery?: string): Promise<CustomerWithBalance[]> {
    return await this.db.customers.findAllWithBalance(searchQuery);
  }

  /**
   * Creates a new customer and enqueues CUSTOMER_CREATE outbox operation in a single atomic transaction.
   */
  async createCustomer(input: CreateCustomerInput): Promise<string> {
    const id = generateUuid();
    const opId = generateUuid();

    // 1. Commit local customer record, atomic customer_no allocation, and outbox queue in an exclusive transaction (§FE-40)
    await this.db.withExclusiveTransaction(async (txDb) => {
      const deviceCode = await txDb.syncState.getDeviceCode();
      const seqStr = await txDb.syncState.get('customer_seq');
      const nextSeq = (parseInt(seqStr ?? '0', 10) || 0) + 1;
      const customerNo = `${deviceCode}-C${String(nextSeq).padStart(4, '0')}`;
      await txDb.syncState.set('customer_seq', String(nextSeq));

      const payload: CustomerCreatePayload = CustomerCreatePayloadSchema.parse({
        id,
        customer_no: customerNo,
        name: input.name.trim(),
        phone: input.phone?.trim() || null,
      });

      await txDb.customers.upsert({
        id: payload.id,
        customer_no: customerNo,
        name: payload.name,
        phone: payload.phone,
      });

      await txDb.outbox.enqueue({
        op_id: opId,
        type: 'CUSTOMER_CREATE',
        payload,
      });
    });

    return id;
  }

  /**
   * Updates an existing customer and enqueues CUSTOMER_PATCH outbox operation with baseSeq for conflict tracking.
   */
  async updateCustomer(id: string, fields: UpdateCustomerFields): Promise<void> {
    const opId = generateUuid();

    // 1. Validate patch fields
    const validatedFields = CustomerPatchFieldsSchema.parse({
      ...(fields.name !== undefined ? { name: fields.name.trim() } : {}),
      ...(fields.phone !== undefined ? { phone: fields.phone?.trim() || null } : {}),
    });

    // 2. Read synchronization cursor (baseSeq) and deviceId
    const baseSeq = await this.db.syncState.getCursor();
    const deviceId = await this.db.syncState.getDeviceId();

    const patchPayload: CustomerPatchPayload = CustomerPatchPayloadSchema.parse({
      id,
      baseSeq,
      deviceId,
      fields: validatedFields,
    });

    // 3. Commit local patch and outbox queue atomically
    await this.db.withExclusiveTransaction(async (txDb) => {
      const existing = await txDb.customers.findById(id);
      if (!existing) {
        throw new Error(`Customer ${id} not found`);
      }

      await txDb.customers.upsert({
        id: existing.id,
        name: validatedFields.name ?? existing.name,
        phone: validatedFields.phone !== undefined ? validatedFields.phone : existing.phone,
      });

      await txDb.outbox.enqueue({
        op_id: opId,
        type: 'CUSTOMER_PATCH',
        payload: patchPayload,
      });
    });
  }

  /**
   * Soft deletes a customer and enqueues CUSTOMER_DELETE outbox operation atomically.
   */
  async deleteCustomer(id: string): Promise<void> {
    const opId = generateUuid();
    const now = Date.now();

    const payload: CustomerDeletePayload = CustomerDeletePayloadSchema.parse({ id });

    await this.db.withExclusiveTransaction(async (txDb) => {
      await txDb.customers.softDelete(id, now);

      await txDb.outbox.enqueue({
        op_id: opId,
        type: 'CUSTOMER_DELETE',
        payload,
      });
    });
  }

  /**
   * Seeds realistic sample customers with typical Kirana udhaar credit balances
   */
  async seedSampleCustomers(): Promise<void> {
    const samples = [
      {
        name: 'Ramesh Sharma',
        phone: '9876543210',
        initialUdhaarPaise: 45000, // ₹450.00
      },
      {
        name: 'Pooja Verma',
        phone: '9812345678',
        initialUdhaarPaise: 12000, // ₹120.00
      },
      {
        name: 'Mohan Lal',
        phone: '9823456789',
        initialUdhaarPaise: 0, // ₹0.00 (All clear)
      },
    ];

    for (const sample of samples) {
      const custId = await this.createCustomer({
        name: sample.name,
        phone: sample.phone,
      });

      if (sample.initialUdhaarPaise > 0) {
        const entryId = generateUuid();
        const now = Date.now();
        await this.db.ledger.recordEntry({
          id: entryId,
          customer_id: custId,
          created_by: 'owner',
          delta_paise: sample.initialUdhaarPaise,
          reason: 'CREDIT_SALE',
          at: now,
        });
      }
    }
  }
}
