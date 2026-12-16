// The filter of every product query (ADR-010; system architecture §11): the store first, always,
// then what the caller asked for, each value quoted so that it cannot change the expression. A
// caller passes typed criteria, never filter text.
import { optionFilterValue } from '@sb/core';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';

export interface ProductSearchFilter {
  readonly status?: 'draft' | 'active' | 'archived';
  readonly available?: boolean;
  readonly collectionId?: Uuid;
  /** This vendor, or any of several; none for an empty list. */
  readonly vendor?: string | readonly string[];
  readonly productType?: string | readonly string[];
  /** Any of these tags. */
  readonly tags?: readonly string[];
  /** For each option, any of its values; every option named must match. */
  readonly options?: readonly { readonly name: string; readonly values: readonly string[] }[];
  /** Bounds of the lowest price, in minor units. */
  readonly priceMin?: number;
  readonly priceMax?: number;
}

/** A string literal of Meilisearch's filter syntax: `\` and `"` escaped. */
export function quoted(text: string): string {
  return `"${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

/** `attribute = "value"`, or `IN` for several; no clause for none. */
function oneOf(attribute: string, values: string | readonly string[] | undefined): string[] {
  if (values === undefined || values.length === 0) return [];
  return typeof values === 'string'
    ? [`${attribute} = ${quoted(values)}`]
    : [`${attribute} IN [${values.map(quoted).join(', ')}]`];
}

function integer(value: number): string {
  // Verified boundary: amounts are integers; anything else would be a defect of the caller.
  if (!Number.isSafeInteger(value)) throw new RangeError(`Not an integer: ${String(value)}`);
  return String(value);
}

export function productFilter(storeId: Uuid, filter: ProductSearchFilter): string {
  const clauses = [`store_id = ${quoted(storeId)}`];
  if (filter.status !== undefined) clauses.push(`status = ${quoted(filter.status)}`);
  if (filter.available !== undefined) clauses.push(`available = ${String(filter.available)}`);
  if (filter.collectionId !== undefined) {
    clauses.push(
      `collection_ids = ${quoted(encodeTypeId(ID_PREFIXES.collection, filter.collectionId))}`,
    );
  }
  clauses.push(
    ...oneOf('vendor', filter.vendor),
    ...oneOf('product_type', filter.productType),
    ...oneOf('tags', filter.tags),
    ...(filter.options ?? []).flatMap(({ name, values }) =>
      oneOf(
        'option_pairs',
        values.map((value) => optionFilterValue(name, value)),
      ),
    ),
  );
  if (filter.priceMin !== undefined) clauses.push(`price_min >= ${integer(filter.priceMin)}`);
  if (filter.priceMax !== undefined) clauses.push(`price_min <= ${integer(filter.priceMax)}`);
  return clauses.join(' AND ');
}
