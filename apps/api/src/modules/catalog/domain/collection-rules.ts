// Collections (CAT-004, CAT-005): the rules of an automated collection and their evaluation, and
// what a collection's settings must satisfy. A rule compares one field of a product with a value:
// text (title, vendor, product type) and tags case aside; price and stock when some variant
// satisfies the comparison. Stock is what a tracked variant has available across locations; an
// untracked variant has none to compare. Pure: the membership job feeds it products.
import type { FieldIssue } from '@sb/core';

export const RULE_FIELDS = ['tag', 'title', 'vendor', 'productType', 'price', 'stock'] as const;

export const RULE_RELATIONS = [
  'equals',
  'not_equals',
  'contains',
  'not_contains',
  'starts_with',
  'ends_with',
  'greater_than',
  'less_than',
] as const;

export const COLLECTION_SORT_ORDERS = [
  'manual',
  'title_asc',
  'title_desc',
  'price_asc',
  'price_desc',
  'created_desc',
  'created_asc',
] as const;

export type CollectionKind = 'manual' | 'automated';
export type RulesMatch = 'all' | 'any';
export type CollectionSortOrder = (typeof COLLECTION_SORT_ORDERS)[number];

type TextRelation =
  'equals' | 'not_equals' | 'contains' | 'not_contains' | 'starts_with' | 'ends_with';
type NumberRelation = 'equals' | 'not_equals' | 'greater_than' | 'less_than';

export type CollectionRule =
  | {
      readonly field: 'tag';
      readonly relation: 'equals' | 'not_equals';
      readonly value: string;
    }
  | {
      readonly field: 'title' | 'vendor' | 'productType';
      readonly relation: TextRelation;
      readonly value: string;
    }
  | {
      readonly field: 'price' | 'stock';
      readonly relation: NumberRelation;
      /** Minor units for a price; units for stock. */
      readonly value: number;
    };

/** What rules read of a product. */
export interface RuleSubject {
  readonly title: string;
  readonly vendor: string | null;
  readonly productType: string | null;
  readonly tags: readonly string[];
  readonly variants: readonly {
    readonly priceAmount: number;
    /** Available across locations; `null` for an untracked variant. */
    readonly available: number | null;
  }[];
}

function fold(text: string): string {
  return text.toLowerCase();
}

function compareText(actual: string, relation: TextRelation, expected: string): boolean {
  const a = fold(actual);
  const e = fold(expected);
  switch (relation) {
    case 'equals':
      return a === e;
    case 'not_equals':
      return a !== e;
    case 'contains':
      return a.includes(e);
    case 'not_contains':
      return !a.includes(e);
    case 'starts_with':
      return a.startsWith(e);
    case 'ends_with':
      return a.endsWith(e);
  }
}

function compareNumber(actual: number, relation: NumberRelation, expected: number): boolean {
  switch (relation) {
    case 'equals':
      return actual === expected;
    case 'not_equals':
      return actual !== expected;
    case 'greater_than':
      return actual > expected;
    case 'less_than':
      return actual < expected;
  }
}

export function matchesRule(product: RuleSubject, rule: CollectionRule): boolean {
  switch (rule.field) {
    case 'tag': {
      const has = product.tags.some((tag) => fold(tag) === fold(rule.value));
      return rule.relation === 'equals' ? has : !has;
    }
    case 'title':
      return compareText(product.title, rule.relation, rule.value);
    case 'vendor':
      return compareText(product.vendor ?? '', rule.relation, rule.value);
    case 'productType':
      return compareText(product.productType ?? '', rule.relation, rule.value);
    case 'price':
      return product.variants.some(({ priceAmount }) =>
        compareNumber(priceAmount, rule.relation, rule.value),
      );
    case 'stock':
      return product.variants.some(
        ({ available }) =>
          available !== null && compareNumber(available, rule.relation, rule.value),
      );
  }
}

/** Whether the product belongs: every rule matches (`all`) or one does (`any`); never without rules. */
export function matchesRules(
  product: RuleSubject,
  rules: readonly CollectionRule[],
  match: RulesMatch,
): boolean {
  if (rules.length === 0) return false;
  return match === 'all'
    ? rules.every((rule) => matchesRule(product, rule))
    : rules.some((rule) => matchesRule(product, rule));
}

/** Whether evaluating the rules needs the variants' stock. */
export function rulesNeedStock(rules: readonly CollectionRule[]): boolean {
  return rules.some(({ field }) => field === 'stock');
}

/** A manual collection keeps the merchant's order; an automated one the newest products first. */
export function defaultSortOrder(kind: CollectionKind): CollectionSortOrder {
  return kind === 'manual' ? 'manual' : 'created_desc';
}

/**
 * Problems with a collection's settings: an automated collection needs rules and has no order of
 * its own to keep; a manual one has no rules.
 */
export function collectionIssues(settings: {
  readonly kind: CollectionKind;
  readonly rules: readonly CollectionRule[];
  readonly sortOrder: CollectionSortOrder;
}): FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (settings.kind === 'manual' && settings.rules.length > 0) {
    issues.push({
      path: 'rules',
      code: 'not_allowed',
      message: 'A manual collection has no rules; its products are picked by hand.',
    });
  }
  if (settings.kind === 'automated' && settings.rules.length === 0) {
    issues.push({
      path: 'rules',
      code: 'too_small',
      message: 'An automated collection needs at least one rule.',
    });
  }
  if (settings.kind === 'automated' && settings.sortOrder === 'manual') {
    issues.push({
      path: 'sortOrder',
      code: 'not_allowed',
      message: 'The products of an automated collection have no order picked by hand.',
    });
  }
  return issues;
}
