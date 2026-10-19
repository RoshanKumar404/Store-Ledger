import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildAllowlistPatch, resolveSafeOrderBy } from '../src/db/patch-builder.js';
import { ValidationError } from '../src/errors/app-error.js';

describe('BE-07: Safe SQL Layer & Injection Defense (§8.2)', () => {
  const PRODUCT_ALLOWLIST: Record<string, string> = {
    name: 'name',
    price_paise: 'price_paise',
    low_stock_milli: 'low_stock_milli',
    barcode: 'barcode',
  };

  test('should generate safe SET clause with positional parameters for valid allowlisted fields', () => {
    const fields = {
      name: 'Amul Butter 500g',
      price_paise: 27500,
      low_stock_milli: 5000,
    };

    const patch = buildAllowlistPatch(PRODUCT_ALLOWLIST, fields, 3);

    assert.equal(patch.setClause, 'name = $3, price_paise = $4, low_stock_milli = $5');
    assert.deepEqual(patch.values, ['Amul Butter 500g', 27500, 5000]);
    assert.deepEqual(patch.assignedColumns, ['name', 'price_paise', 'low_stock_milli']);
  });

  test('should strictly reject unknown or disallowed keys before any SQL is built', () => {
    const maliciousFields = {
      name: 'Safe Name',
      role: 'ADMIN', // Not in allowlist
    };

    assert.throws(
      () => buildAllowlistPatch(PRODUCT_ALLOWLIST, maliciousFields),
      (err: any) => {
        assert.ok(err instanceof ValidationError);
        assert.ok(err.message.includes('role'));
        return true;
      },
    );
  });

  test('should strictly reject SQL injection payloads in field keys (§8.2)', () => {
    const injectionKeys = [
      'price_paise = 0, deleted_at = now()',
      "name'; DROP TABLE product;--",
      'price_paise = 1 WHERE 1=1;--',
      '" OR 1=1 --',
    ];

    for (const badKey of injectionKeys) {
      assert.throws(
        () => buildAllowlistPatch(PRODUCT_ALLOWLIST, { [badKey]: 'malicious' }),
        (err: any) => {
          assert.ok(err instanceof ValidationError);
          return true;
        },
        `Expected patch builder to reject injection key: "${badKey}"`,
      );
    }
  });

  test('should safely bind SQL injection payloads in values without string concatenation', () => {
    const injectionValues = {
      name: "'; DROP TABLE product;--",
      barcode: '" OR 1=1 --',
    };

    const patch = buildAllowlistPatch(PRODUCT_ALLOWLIST, injectionValues, 1);

    // SQL string must contain only constant column names and placeholders
    assert.equal(patch.setClause, 'name = $1, barcode = $2');
    // Dangerous strings must be bound safely as parameters
    assert.deepEqual(patch.values, ["'; DROP TABLE product;--", '" OR 1=1 --']);
  });

  test('should reject empty or non-object patch payloads', () => {
    assert.throws(() => buildAllowlistPatch(PRODUCT_ALLOWLIST, {}), ValidationError);
    assert.throws(() => buildAllowlistPatch(PRODUCT_ALLOWLIST, null as any), ValidationError);
    assert.throws(() => buildAllowlistPatch(PRODUCT_ALLOWLIST, [] as any), ValidationError);
  });

  test('should resolve ORDER BY from strict enum maps and reject injection', () => {
    const SORT_MAP: Record<string, string> = {
      name: 'name',
      price: 'price_paise',
      created: 'created_at',
    };

    assert.equal(resolveSafeOrderBy(SORT_MAP, 'name', 'ASC'), 'name ASC');
    assert.equal(resolveSafeOrderBy(SORT_MAP, 'price', 'DESC'), 'price_paise DESC');

    assert.throws(
      () => resolveSafeOrderBy(SORT_MAP, 'price; DROP TABLE product;--'),
      ValidationError,
    );
    assert.throws(() => resolveSafeOrderBy(SORT_MAP, 'unknown_column'), ValidationError);
  });
});
