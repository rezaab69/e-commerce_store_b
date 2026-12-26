// SQL helpers of the catalog's repositories.

/** Whether `error` (or what it wraps) is a violation of the unique index `constraint`. */
export function violates(error: unknown, constraint: string): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 3 && current instanceof Error; depth += 1) {
    if (
      'code' in current &&
      current.code === '23505' &&
      'constraint' in current &&
      current.constraint === constraint
    ) {
      return true;
    }
    current = current.cause;
  }
  return false;
}
