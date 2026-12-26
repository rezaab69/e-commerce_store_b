// SQL helpers of the content module's repositories.

/** Whether `error` (or what it wraps) violates the unique key `constraint`. */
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

/** `text` in a `LIKE` pattern: `%`, `_` and `\` in it match themselves. */
export function likeLiteral(text: string): string {
  return text.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
}
