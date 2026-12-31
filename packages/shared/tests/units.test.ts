import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  unitsFor,
  parseQtyToMilli,
  parseOptionalQtyToMilli,
  toBaseMilli,
  formatMixedStock,
  AddStockPayloadSchema,
  CreateSalePayloadSchema,
  type UnitOption,
} from '../src/index.js';

describe('Shared Multi-Unit Helpers & Schemas (v3.2)', () => {
  const box80: UnitOption = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Box',
    factorMilli: 80000,
    pricePaise: 90000,
  };
  const pety100: UnitOption = {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Pety',
    factorMilli: 100000,
    pricePaise: 110000,
  };

  it('parseQtyToMilli parses up to 3 decimals and rejects invalid inputs', () => {
    assert.equal(parseQtyToMilli('0.250'), 250);
    assert.equal(parseQtyToMilli('2'), 2000);
    assert.equal(parseQtyToMilli('1.5'), 1500);
    assert.throws(() => parseQtyToMilli('1.2345'));
    assert.throws(() => parseQtyToMilli('abc'));
    assert.throws(() => parseQtyToMilli('-1'));
    assert.throws(() => parseQtyToMilli('0'));
    assert.throws(() => parseQtyToMilli(''));
  });

  it('parseOptionalQtyToMilli treats empty or zero as 0 and rejects invalid inputs', () => {
    assert.equal(parseOptionalQtyToMilli(''), 0);
    assert.equal(parseOptionalQtyToMilli('0'), 0);
    assert.equal(parseOptionalQtyToMilli('0.5'), 500);
    assert.throws(() => parseOptionalQtyToMilli('-1'));
    assert.throws(() => parseOptionalQtyToMilli('1.2345'));
  });

  it('toBaseMilli enforces whole-piece rule on countable units and allows measured fractions', () => {
    // 0.5 Box of 80 pc -> 40 pc (accepted)
    assert.equal(toBaseMilli(500, 80000, 'pc'), 40000);
    // 0.333 Box -> 26.640 pc (rejected)
    assert.throws(() => toBaseMilli(333, 80000, 'pc'), /UNIT_FRACTION/);
    // 1.5 pc of countable unit -> rejected
    assert.throws(() => toBaseMilli(1500, 1000, 'pc'), /UNIT_FRACTION/);
    // 0.250 kg of measured unit -> accepted
    assert.equal(toBaseMilli(250, 1000, 'kg'), 250);
  });

  it('formatMixedStock formats mixed pack + base quantities accurately', () => {
    assert.equal(formatMixedStock(420000, 'pc', [box80]), '5 Box + 20 pc');
    assert.equal(formatMixedStock(0, 'pc', [box80]), '0 pc');
    assert.equal(formatMixedStock(1000000, 'pc', [pety100]), '10 Pety');
  });

  it('unitsFor returns base unit first followed by active packs', () => {
    const archived: UnitOption = { ...pety100, archivedAt: 1700000000000 };
    const list = unitsFor({ unit: 'pc', price_paise: 1200, units: [box80, archived] });
    assert.equal(list.length, 2);
    assert.equal(list[0]!.id, null);
    assert.equal(list[0]!.factorMilli, 1000);
    assert.equal(list[1]!.name, 'Box');
  });

  it('AddStockPayloadSchema accepts valid multi-unit entry and rejects mismatched delta_milli', () => {
    const valid = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      product_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      delta_milli: 160000,
      reason: 'PURCHASE',
      at: 1700000000000,
      entry_unit_id: box80.id,
      entry_unit_name: 'Box',
      entry_factor_milli: 80000,
      entry_qty_milli: 2000,
    };
    assert.doesNotThrow(() => AddStockPayloadSchema.parse(valid));

    const mismatched = { ...valid, delta_milli: 170000 };
    assert.throws(() => AddStockPayloadSchema.parse(mismatched));
  });

  it('CreateSalePayloadSchema accepts valid multi-unit sale item and rejects mismatched base_qty_milli', () => {
    const saleId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const prodId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const valid = {
      sale: {
        id: saleId,
        total_paise: 90000,
        payment: 'CASH',
        sold_at: 1700000000000,
      },
      items: [
        {
          id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
          sale_id: saleId,
          product_id: prodId,
          qty_milli: 1000,
          unit_price_paise: 90000,
          line_total_paise: 90000,
          unit_id: box80.id,
          unit_name: 'Box',
          unit_factor_milli: 80000,
          base_qty_milli: 80000,
        },
      ],
      movements: [
        {
          id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
          product_id: prodId,
          delta_milli: -80000,
          reason: 'SALE',
          ref_id: saleId,
          at: 1700000000000,
        },
      ],
    };
    assert.doesNotThrow(() => CreateSalePayloadSchema.parse(valid));

    const mismatched = {
      ...valid,
      items: [{ ...valid.items[0]!, base_qty_milli: 1000 }],
    };
    assert.throws(() => CreateSalePayloadSchema.parse(mismatched));
  });
});
