import { ENTITLEMENT_KINDS, type EntitlementKey } from '@sb/contracts';

export type OverrideValue = boolean | number | string | null;

/**
 * The value of an entitlement as staff write it: `yes` or `no` for a feature, a whole number for a
 * count, `unlimited` for one without a limit, a word for the rest. `undefined`: it is none.
 */
export function overrideValueOf(key: EntitlementKey, text: string): OverrideValue | undefined {
  const value = text.trim().toLowerCase();
  const kind = ENTITLEMENT_KINDS[key];
  if (kind === 'feature') return value === 'yes' ? true : value === 'no' ? false : undefined;
  if (kind === 'enum') return value === '' ? undefined : value;
  if (kind === 'limit' && value === 'unlimited') return null;
  return /^\d{1,15}$/.test(value) ? Number(value) : undefined;
}

/** The same the other way round. */
export function overrideText(value: OverrideValue): string {
  if (value === null) return 'unlimited';
  return typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value);
}
