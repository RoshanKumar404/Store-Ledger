export type UnitOption = {
  id: string | null; // null = the product's own base unit
  name: string;      // e.g. "pc", "Box"
  factorMilli: number; // base units per 1 of this unit * 1000 (box of 300 -> 300000)
  pricePaise: number;
  barcode?: string | null;
  archivedAt?: number | null;
};

/**
 * Returns available non-archived UnitOptions for a product,
 * always starting with the product's base unit (id = null, factorMilli = 1000).
 */
export function unitsFor(product: {
  unit: string;
  price_paise: number;
  units?: UnitOption[];
}): UnitOption[] {
  const activePacks = (product.units ?? []).filter((u) => !u.archivedAt);
  return [
    { id: null, name: product.unit, factorMilli: 1000, pricePaise: product.price_paise },
    ...activePacks,
  ];
}

export const COUNTABLE_BASE_UNITS = new Set(['pc', 'pkt', 'box', 'bottle']);

export function isCountableUnit(unit: string): boolean {
  return COUNTABLE_BASE_UNITS.has(unit.trim().toLowerCase());
}

/**
 * String-based quantity parser avoiding float surprises.
 * Rejects empty, negative, non-numeric, or > 3 decimal places.
 */
export function parseQtyToMilli(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Quantity is required');
  if (!/^\d+(\.\d{1,3})?$/.test(trimmed)) {
    throw new Error('Enter a valid quantity with up to 3 decimal places');
  }
  const [wholeStr, fracStr = ''] = trimmed.split('.');
  const whole = Number(wholeStr);
  const frac = Number(fracStr.padEnd(3, '0'));
  const milli = whole * 1000 + frac;
  if (!Number.isSafeInteger(milli) || milli <= 0) {
    throw new Error('Quantity must be greater than zero');
  }
  return milli;
}

/**
 * Parses an optional quantity box (empty string -> 0, "0" -> 0, otherwise same rules as parseQtyToMilli).
 */
export function parseOptionalQtyToMilli(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  if (!/^\d+(\.\d{1,3})?$/.test(trimmed)) {
    throw new Error('Enter a valid quantity with up to 3 decimal places');
  }
  const [wholeStr, fracStr = ''] = trimmed.split('.');
  const milli = Number(wholeStr) * 1000 + Number(fracStr.padEnd(3, '0'));
  if (!Number.isSafeInteger(milli) || milli < 0) {
    throw new Error('Quantity is invalid');
  }
  return milli;
}

/**
 * Converts a milli-quantity in a sold/entered unit into base milli-units.
 * Throws 'UNIT_FRACTION' if the result is not a whole number of base milli-units,
 * or if baseUnit is countable and the result is not a whole base unit (multiple of 1000).
 */
export function toBaseMilli(qtyMilli: number, factorMilli: number, baseUnit?: string): number {
  if (!Number.isSafeInteger(qtyMilli) || !Number.isSafeInteger(factorMilli) || factorMilli <= 0) {
    throw new Error('UNIT_FRACTION');
  }
  const prod = qtyMilli * factorMilli;
  if (!Number.isSafeInteger(prod) || prod % 1000 !== 0) {
    throw new Error('UNIT_FRACTION');
  }
  const baseMilli = prod / 1000;
  if (baseUnit && isCountableUnit(baseUnit) && baseMilli % 1000 !== 0) {
    throw new Error('UNIT_FRACTION');
  }
  return baseMilli;
}

/**
 * Formats base milli-units into human-readable mixed units, e.g.:
 * 1,220,000 milli-pcs with Box(300,000) -> "4 Box + 20 pc"
 */
export function formatMixedStock(
  baseMilli: number,
  baseName: string,
  packs: UnitOption[] = [],
): string {
  const isNegative = baseMilli < 0;
  let rest = Math.abs(Math.trunc(baseMilli));
  const parts: string[] = [];

  const activePacks = packs
    .filter((p) => !p.archivedAt && p.factorMilli > 1000)
    .sort((a, b) => b.factorMilli - a.factorMilli);

  for (const p of activePacks) {
    const n = Math.floor(rest / p.factorMilli);
    if (n > 0) {
      parts.push(`${n} ${p.name}`);
      rest -= n * p.factorMilli;
    }
  }

  if (rest > 0 || parts.length === 0) {
    parts.push(`${Number((rest / 1000).toFixed(3))} ${baseName}`);
  }

  return `${isNegative ? '-' : ''}${parts.join(' + ')}`;
}
