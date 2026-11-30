import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  OP_TYPES,
  PULL_ENTITIES,
  OP_PERMISSIONS,
  ENTITY_VISIBILITY,
  can,
  ROLE_DEFAULT_PERMISSIONS,
  PermissionFlagsSchema,
  type UserContext,
} from '../src/index.js';

describe('Shared Package: Permissions & Visibility (SH-03)', () => {
  it('should have a permission entry in OP_PERMISSIONS for every OP_TYPE', () => {
    for (const opType of Object.values(OP_TYPES)) {
      assert.ok(
        OP_PERMISSIONS[opType],
        `Missing OP_PERMISSIONS entry for operation type: ${opType}`
      );
    }
  });

  it('should have a visibility entry in ENTITY_VISIBILITY for every PULL_ENTITY', () => {
    for (const entity of PULL_ENTITIES) {
      assert.ok(
        ENTITY_VISIBILITY[entity],
        `Missing ENTITY_VISIBILITY entry for pull entity: ${entity}`
      );
    }
  });

  it('should strictly validate PermissionFlagsSchema', () => {
    const valid = {
      sell: true,
      sell_credit: false,
      credit_limit_paise: 50000,
      discount_max_pct: 10,
      stock_view: true,
      stock_propose: true,
      stock_direct: false,
      price_view: true,
      customer_add: true,
      expense_add: false,
    };
    const parsed = PermissionFlagsSchema.parse(valid);
    assert.deepEqual(parsed, valid);

    // Rejects unknown keys
    assert.throws(() => {
      PermissionFlagsSchema.parse({ ...valid, extra_cheat: true });
    });
  });

  it('should grant full capability to OWNER regardless of flags', () => {
    const owner: UserContext = {
      id: '00000000-0000-0000-0000-000000000001',
      shopId: '00000000-0000-0000-0000-000000000002',
      role: 'OWNER',
    };

    assert.equal(can(owner, 'view_profit'), true);
    assert.equal(can(owner, 'manage_staff'), true);
    assert.equal(can(owner, 'PURCHASE_CREATE'), true);
    assert.equal(can(owner, 'SALE_REVIEW'), true);
    assert.equal(can(owner, 'STOCK_REVIEW'), true);
    assert.equal(can(owner, 'EXPENSE_REVIEW'), true);
    assert.equal(can(owner, 'CREATE_SALE'), true);
  });

  it('should deny all actions if user is null or active === false', () => {
    assert.equal(can(null, 'CREATE_SALE'), false);
    assert.equal(can(undefined, 'CREATE_SALE'), false);

    const inactiveOwner: UserContext = {
      id: '00000000-0000-0000-0000-000000000001',
      shopId: '00000000-0000-0000-0000-000000000002',
      role: 'OWNER',
      active: false,
    };
    assert.equal(can(inactiveOwner, 'CREATE_SALE'), false);
    assert.equal(can(inactiveOwner, 'view_profit'), false);
  });

  it('should enforce role defaults and permission flags for SALESMAN', () => {
    const salesman: UserContext = {
      id: '00000000-0000-0000-0000-000000000003',
      shopId: '00000000-0000-0000-0000-000000000002',
      role: 'SALESMAN',
      permissions: ROLE_DEFAULT_PERMISSIONS.SALESMAN,
    };

    // Defaults
    assert.equal(can(salesman, 'sell'), true);
    assert.equal(can(salesman, 'CREATE_SALE'), true);
    assert.equal(can(salesman, 'expense_add'), true);
    assert.equal(can(salesman, 'EXPENSE_CREATE'), true);
    assert.equal(can(salesman, 'CASH_CLOSE'), true);
    assert.equal(can(salesman, 'customer_add'), true);
    assert.equal(can(salesman, 'CUSTOMER_CREATE'), true);

    // Prohibited by default
    assert.equal(can(salesman, 'sell_credit'), false);
    assert.equal(can(salesman, 'RECORD_PAYMENT'), false); // Owner only in v3
    assert.equal(can(salesman, 'PURCHASE_CREATE'), false);
    assert.equal(can(salesman, 'SALE_REVIEW'), false);
    assert.equal(can(salesman, 'STOCK_REVIEW'), false);
    assert.equal(can(salesman, 'view_profit'), false);
    assert.equal(can(salesman, 'manage_staff'), false);

    // With explicit sell_credit flag
    const salesmanWithCredit: UserContext = {
      ...salesman,
      permissions: {
        ...salesman.permissions,
        sell_credit: true,
      },
    };
    assert.equal(can(salesmanWithCredit, 'sell_credit'), true);
  });

  it('should enforce role defaults and permission flags for STOREMAN', () => {
    const storeman: UserContext = {
      id: '00000000-0000-0000-0000-000000000004',
      shopId: '00000000-0000-0000-0000-000000000002',
      role: 'STOREMAN',
      permissions: ROLE_DEFAULT_PERMISSIONS.STOREMAN,
    };

    assert.equal(can(storeman, 'stock_propose'), true);
    assert.equal(can(storeman, 'ADD_STOCK'), true);
    assert.equal(can(storeman, 'STOCK_COUNT'), true);
    assert.equal(can(storeman, 'stock_view'), true);

    // Prohibited
    assert.equal(can(storeman, 'sell'), false);
    assert.equal(can(storeman, 'CREATE_SALE'), false);
    assert.equal(can(storeman, 'price_view'), false);
    assert.equal(can(storeman, 'customer_add'), false);
    assert.equal(can(storeman, 'EXPENSE_CREATE'), false);
    assert.equal(can(storeman, 'manage_staff'), false);

    // When price_view flag is granted
    const storemanWithPrice: UserContext = {
      ...storeman,
      permissions: {
        ...storeman.permissions,
        price_view: true,
      },
    };
    assert.equal(can(storemanWithPrice, 'price_view'), true);
  });
});
