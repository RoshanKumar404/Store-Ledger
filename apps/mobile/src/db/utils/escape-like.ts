/**
 * Escape SQL LIKE wildcards (%, _, and \) so user input is treated as literal text.
 *
 * Must be used in SQL as: WHERE column LIKE ? ESCAPE '\'
 * Example:
 *   escapeLike("100%") => "100\\%"
 *   escapeLike("a_b")  => "a\\_b"
 */
export function escapeLike(input: string): string {
  return input.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

/**
 * Format search term for infix substring match: %term%
 */
export function toLikeInfix(term: string): string {
  return `%${escapeLike(term)}%`;
}

/**
 * Format search term for prefix match: term%
 */
export function toLikePrefix(term: string): string {
  return `${escapeLike(term)}%`;
}
