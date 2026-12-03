import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, type AppDatabase } from '../src/db/testing';
import { CustomerService, groupDuplicateCustomersByPhone } from '../src/services/customer.service';

describe('FE-48: Possible Duplicate Customers', () => {
  let db: AppDatabase;
  let customerService: CustomerService;

  beforeEach(async () => {
    db = await createTestDatabase();
    customerService = new CustomerService(db);
  });

  it('groups customers sharing an identical phone and excludes unique or blank phones', async () => {
    await customerService.createCustomer({ name: 'Ramesh A', phone: '9876543210' });
    await customerService.createCustomer({ name: 'Ramesh B', phone: '9876543210' });
    await customerService.createCustomer({ name: 'Suresh', phone: '9123456789' });
    await customerService.createCustomer({ name: 'Walkin', phone: null });

    const all = await db.customers.findAllWithBalance();
    const groups = groupDuplicateCustomersByPhone(all);

    assert.equal(groups.length, 1);
    assert.equal(groups[0]!.phone, '9876543210');
    assert.equal(groups[0]!.customers.length, 2);
  });
});
