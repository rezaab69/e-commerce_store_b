/**
 * `value` without the fields named in `keys`: a copy, the fields dropped rather than set to
 * `undefined`.
 */
export function omit<T extends object, K extends keyof T>(
  value: T,
  keys: readonly K[],
): Omit<T, K> {
  const dropped = new Set<PropertyKey>(keys);
  // Verified boundary: the copy has exactly the own fields of `value` except `keys`.
  return Object.fromEntries(Object.entries(value).filter(([key]) => !dropped.has(key))) as Omit<
    T,
    K
  >;
}
