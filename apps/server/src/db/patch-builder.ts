import { ValidationError } from '../errors/app-error.js';

export interface PatchBuildResult {
  setClause: string;
  values: any[];
  assignedColumns: string[];
}

/**
 * Safe Allowlist Patch Builder (§BE-07, §8.2)
 *
 * Prevents SQL injection by mapping client field keys strictly through an allowlist of constant column identifiers.
 * Never interpolates client field keys into SQL statements.
 * Binds all values as positional parameters ($1, $2, ...).
 * Throws ValidationError if any unknown field key is encountered.
 */
export function buildAllowlistPatch(
  allowlist: Record<string, string>,
  fields: Record<string, any>,
  paramOffset: number = 1,
): PatchBuildResult {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
    throw new ValidationError('Invalid fields payload for patch operation');
  }

  const entries = Object.entries(fields);
  if (entries.length === 0) {
    throw new ValidationError('Patch payload must contain at least one field to update');
  }

  const clauses: string[] = [];
  const values: any[] = [];
  const assignedColumns: string[] = [];
  let currentParamIdx = paramOffset;

  for (const [key, value] of entries) {
    const column = allowlist[key];
    if (!column) {
      throw new ValidationError(`Unknown field in patch payload: "${key}"`);
    }

    clauses.push(`${column} = $${currentParamIdx}`);
    values.push(value);
    assignedColumns.push(column);
    currentParamIdx++;
  }

  return {
    setClause: clauses.join(', '),
    values,
    assignedColumns,
  };
}

/**
 * Enum Map for Safe ORDER BY Clauses (§BE-07, §8.2)
 * Prevents SQL injection in sorting identifiers.
 */
export function resolveSafeOrderBy(
  sortMap: Record<string, string>,
  requestedSort: string,
  direction: 'ASC' | 'DESC' = 'ASC',
): string {
  const safeColumn = sortMap[requestedSort];
  if (!safeColumn) {
    throw new ValidationError(`Invalid sort field: "${requestedSort}"`);
  }
  const safeDir = direction === 'DESC' ? 'DESC' : 'ASC';
  return `${safeColumn} ${safeDir}`;
}
