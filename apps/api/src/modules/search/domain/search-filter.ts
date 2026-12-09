// The filter of every product query (ADR-010; system architecture §11): the store first, always,
// then what the caller asked for, each value quoted so that it cannot change the expression. A
// caller passes typed criteria, never filter text.
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';

export interface ProductSearchFilter {
  readonly status?: 'draft' | 'active' | 'archived';
  readonly available?: boolean;
  readonly collectionId?: Uuid;
  readonly vendor?: string;
  readonly productType?: string;
  /** Any of these tags. */
  readonly tags?: readonly string[];
  /** Bounds of the lowest price, in minor units. */
  readonly priceMin?: number;
  readonly priceMax?: number;
}

/** A string literal of Meilisearch's filter syntax: `\` and `"` escaped. */
export function quoted(text: string): string {
  return `"${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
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
  if (filter.vendor !== undefined) clauses.push(`vendor = ${quoted(filter.vendor)}`);
  if (filter.productType !== undefined) {
    clauses.push(`product_type = ${quoted(filter.productType)}`);
  }
  if (filter.tags !== undefined && filter.tags.length > 0) {
    clauses.push(`tags IN [${filter.tags.map(quoted).join(', ')}]`);
  }
  if (filter.priceMin !== undefined) clauses.push(`price_min >= ${integer(filter.priceMin)}`);
  if (filter.priceMax !== undefined) clauses.push(`price_min <= ${integer(filter.priceMax)}`);
  return clauses.join(' AND ');
}
