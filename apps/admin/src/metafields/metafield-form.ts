// The values of a record's own fields as the form holds them (CAT-010), in the admin's language, and
// what the API is sent for them: only those that changed.
import { decimalInputOf, parseDecimalInput } from '@sb/i18n';

import type { Answer, MetafieldDefinition } from '../api.ts';

export type Metafield = Answer<'getProductMetafields'>['data'][number];
export type OwnerType = MetafieldDefinition['ownerType'];
type Value = Metafield['value'];

/** By key: text for every type; `yes`, `no` or nothing for a yes-or-no. */
export type MetafieldValues = Record<string, string>;

/** The one entry of a list that means no value; no choice of a merchant’s is a space. */
export const NOTHING = ' ';

const DECIMALS = 6;

export function valuesOf(metafields: readonly Metafield[], locale: string): MetafieldValues {
  return Object.fromEntries(
    metafields.map(({ definition, value }) => [
      definition.key,
      textOf(value, locale, hasChoice(definition)),
    ]),
  );
}

/** Whether the value is chosen from a list, which has an entry for none. */
export function hasChoice({ type, rules }: MetafieldDefinition): boolean {
  return type === 'boolean' || (type === 'text' && rules.choices.length > 0);
}

function textOf(value: Value, locale: string, isChosen: boolean): string {
  if (value === null) return isChosen ? NOTHING : '';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  // Verified boundary: a JSON number of the store; the field shows six decimals at most.
  return typeof value === 'number'
    ? decimalInputOf(value.toFixed(DECIMALS) as `${number}`, locale, DECIMALS)
    : value;
}

/** `undefined` for a number nobody can read. */
function valueOf(
  type: MetafieldDefinition['type'],
  text: string,
  locale: string,
): Value | undefined {
  const trimmed = text.trim();
  if (type === 'boolean') return text === NOTHING ? null : text === 'yes';
  if (trimmed === '' || text === NOTHING) return null;
  if (type !== 'number') return text;
  const isNegative = /^[-−]/u.test(trimmed);
  const decimal = parseDecimalInput(isNegative ? trimmed.slice(1) : trimmed, locale, DECIMALS);
  return decimal === null ? undefined : Number(decimal) * (isNegative ? -1 : 1);
}

/** What changed since `metafields`, or the keys of the numbers that are none. */
export function changesOf(
  metafields: readonly Metafield[],
  values: MetafieldValues,
  locale: string,
):
  | { readonly ok: true; readonly values: Record<string, Value> }
  | { readonly ok: false; readonly keys: readonly string[] } {
  const before = valuesOf(metafields, locale);
  const changes: Record<string, Value> = {};
  const wrong: string[] = [];
  for (const { definition } of metafields) {
    const { key, type } = definition;
    const text = values[key];
    if (text === undefined || text === before[key]) continue;
    const value = valueOf(type, text, locale);
    if (value === undefined) wrong.push(key);
    else changes[key] = value;
  }
  return wrong.length > 0 ? { ok: false, keys: wrong } : { ok: true, values: changes };
}
