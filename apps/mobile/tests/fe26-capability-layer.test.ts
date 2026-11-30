import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { can, ROLE_DEFAULT_PERMISSIONS } from '@kirana/shared';
import { useSessionStore } from '../src/store/session.store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('FE-26: Universal Capability Layer & Role Navigation Invariants', () => {
  test('should verify OWNER has complete capabilities across all actions', () => {
    useSessionStore.getState().setSession({
      accessToken: 'token_owner',
      refreshToken: 'rt_owner',
      user: {
        id: 'owner-uuid-1',
        shopId: 'shop-uuid-1',
        role: 'OWNER',
        email: 'owner@kirana.in',
      },
      shop: { id: 'shop-uuid-1', name: 'Kirana Store' },
    });

    const user = useSessionStore.getState().user!;
    assert.equal(can(user, 'sell'), true);
    assert.equal(can(user, 'view_profit'), true);
    assert.equal(can(user, 'view_reports'), true);
    assert.equal(can(user, 'manage_staff'), true);
    assert.equal(can(user, 'approve_stock'), true);
    assert.equal(can(user, 'stock_propose'), true);
    assert.equal(can(user, 'stock_view'), true);
    assert.equal(can(user, 'price_view'), true);
  });

  test('should verify SALESMAN default capabilities and permission flag overrides', () => {
    // 1. Default SALESMAN
    useSessionStore.getState().setSession({
      accessToken: 'token_salesman',
      refreshToken: 'rt_salesman',
      user: {
        id: 'salesman-uuid-1',
        shopId: 'shop-uuid-1',
        username: 'ramu_sales',
        role: 'SALESMAN',
        permissions: ROLE_DEFAULT_PERMISSIONS.SALESMAN,
      },
      shop: { id: 'shop-uuid-1', name: 'Kirana Store' },
    });

    let user = useSessionStore.getState().user!;
    assert.equal(can(user, 'sell'), true);
    assert.equal(can(user, 'stock_view'), true);
    assert.equal(can(user, 'customer_add'), true);
    assert.equal(can(user, 'expense_add'), true);
    assert.equal(can(user, 'sell_credit'), false);
    assert.equal(can(user, 'view_profit'), false);
    assert.equal(can(user, 'manage_staff'), false);

    // 2. Grant sell_credit dynamically
    useSessionStore.getState().updateUser({
      permissions: {
        ...user.permissions,
        sell_credit: true,
      } as any,
    });

    user = useSessionStore.getState().user!;
    assert.equal(can(user, 'sell_credit'), true, 'Dynamically granted flag must evaluate immediately');
  });

  test('should verify STOREMAN default capabilities', () => {
    useSessionStore.getState().setSession({
      accessToken: 'token_storeman',
      refreshToken: 'rt_storeman',
      user: {
        id: 'storeman-uuid-1',
        shopId: 'shop-uuid-1',
        username: 'shyam_store',
        role: 'STOREMAN',
        permissions: ROLE_DEFAULT_PERMISSIONS.STOREMAN,
      },
      shop: { id: 'shop-uuid-1', name: 'Kirana Store' },
    });

    const user = useSessionStore.getState().user!;
    assert.equal(can(user, 'stock_view'), true);
    assert.equal(can(user, 'stock_propose'), true);
    assert.equal(can(user, 'sell'), false);
    assert.equal(can(user, 'price_view'), false);
    assert.equal(can(user, 'customer_add'), false);
    assert.equal(can(user, 'manage_staff'), false);
  });

  test('Architectural Invariant: Zero screen files contain raw role string comparison (§FE-26)', () => {
    const screensDir = path.resolve(__dirname, '../src/screens');
    const screenFiles = fs.readdirSync(screensDir).filter((f) => f.endsWith('.tsx'));

    const forbiddenPatterns = [
      /role\s*===?\s*['"]OWNER['"]/i,
      /role\s*===?\s*['"]SALESMAN['"]/i,
      /role\s*===?\s*['"]STOREMAN['"]/i,
      /role\s*===?\s*['"]EMPLOYEE['"]/i,
    ];

    for (const file of screenFiles) {
      const content = fs.readFileSync(path.join(screensDir, file), 'utf-8');
      for (const pattern of forbiddenPatterns) {
        assert.ok(
          !pattern.test(content),
          `Screen "${file}" violates FE-26 architectural invariant: found raw role check matching ${pattern}. Must use useCan() instead.`
        );
      }
    }
  });
});
