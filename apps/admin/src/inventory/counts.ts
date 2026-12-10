import { INVENTORY_QUANTITY_MAX } from '@sb/contracts';
import { parseDecimalInput } from '@sb/i18n';

export interface CountedChange {
  readonly variantId: string;
  readonly onHand: number;
}

/**
 * The counts typed in the inventory table, in the admin's language, as the changes
 * `adjustInventory` takes: only those that differ from what is on hand. A value that is not a
 * whole number from 0 to the API's maximum is reported.
 */
export function countsOf(
  edits: ReadonlyMap<string, string>,
  onHand: ReadonlyMap<string, number>,
  locale: string,
):
  | { readonly ok: true; readonly changes: CountedChange[] }
  | { readonly ok: false; readonly invalid: string[] } {
  const invalid: string[] = [];
  const changes: CountedChange[] = [];
  for (const [variantId, text] of edits) {
    const parsed = parseDecimalInput(text, locale, 0);
    const value = parsed === null ? null : Number(parsed);
    if (value === null || !Number.isSafeInteger(value) || value > INVENTORY_QUANTITY_MAX) {
      invalid.push(variantId);
    } else if (value !== onHand.get(variantId)) {
      changes.push({ variantId, onHand: value });
    }
  }
  return invalid.length === 0 ? { ok: true, changes } : { ok: false, invalid };
}
