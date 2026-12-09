import {
  COLLECTION_RULE_FIELDS,
  COLLECTION_RULE_RELATIONS,
  COLLECTION_SORT_ORDERS as CONTRACT_SORT_ORDERS,
} from '@sb/contracts';
import { COLLECTION_SORT_ORDERS as TABLE_SORT_ORDERS } from '@sb/db';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  COLLECTION_SORT_ORDERS,
  type CollectionRule,
  collectionIssues,
  defaultSortOrder,
  matchesRule,
  matchesRules,
  RULE_FIELDS,
  RULE_RELATIONS,
  rulesNeedStock,
  type RuleSubject,
} from './collection-rules.ts';

function subject(overrides: Partial<RuleSubject> = {}): RuleSubject {
  return {
    title: 'Linen Shirt',
    vendor: 'Acme',
    productType: 'Shirts',
    tags: ['Summer', 'linen'],
    variants: [
      { priceAmount: 2_500, available: 3 },
      { priceAmount: 4_000, available: null },
    ],
    ...overrides,
  };
}

describe('a collection rule (CAT-005)', () => {
  it('matches a tag the product has, case aside, and refuses one it has not', () => {
    expect(matchesRule(subject(), { field: 'tag', relation: 'equals', value: 'summer' })).toBe(
      true,
    );
    expect(matchesRule(subject(), { field: 'tag', relation: 'equals', value: 'Winter' })).toBe(
      false,
    );
    expect(matchesRule(subject(), { field: 'tag', relation: 'not_equals', value: 'WINTER' })).toBe(
      true,
    );
    expect(matchesRule(subject(), { field: 'tag', relation: 'not_equals', value: 'LINEN' })).toBe(
      false,
    );
  });

  it.each([
    ['title', 'equals', 'linen shirt', true],
    ['title', 'contains', 'EN SH', true],
    ['title', 'not_contains', 'wool', true],
    ['title', 'starts_with', 'linen', true],
    ['title', 'ends_with', 'shirt', true],
    ['title', 'ends_with', 'linen', false],
    ['vendor', 'equals', 'ACME', true],
    ['vendor', 'not_equals', 'acme', false],
    ['productType', 'contains', 'shirt', true],
    ['productType', 'starts_with', 'pants', false],
  ] as const)('compares %s %s %j as text, case aside: %s', (field, relation, value, expected) => {
    expect(matchesRule(subject(), { field, relation, value })).toBe(expected);
  });

  it('treats a product without a vendor or type as having empty text', () => {
    const bare = subject({ vendor: null, productType: null });

    expect(matchesRule(bare, { field: 'vendor', relation: 'equals', value: 'Acme' })).toBe(false);
    expect(matchesRule(bare, { field: 'vendor', relation: 'not_equals', value: 'Acme' })).toBe(
      true,
    );
    expect(matchesRule(bare, { field: 'productType', relation: 'contains', value: 'x' })).toBe(
      false,
    );
  });

  it.each([
    ['equals', 4_000, true],
    ['equals', 3_000, false],
    ['not_equals', 2_500, true],
    ['greater_than', 3_999, true],
    ['greater_than', 4_000, false],
    ['less_than', 2_501, true],
    ['less_than', 2_500, false],
  ] as const)('matches when some variant’s price is %s %i: %s', (relation, value, expected) => {
    expect(matchesRule(subject(), { field: 'price', relation, value })).toBe(expected);
  });

  it('counts only the stock of tracked variants', () => {
    expect(matchesRule(subject(), { field: 'stock', relation: 'greater_than', value: 2 })).toBe(
      true,
    );
    expect(matchesRule(subject(), { field: 'stock', relation: 'less_than', value: 1 })).toBe(false);
    expect(matchesRule(subject(), { field: 'stock', relation: 'equals', value: 3 })).toBe(true);
    const untracked = subject({ variants: [{ priceAmount: 100, available: null }] });
    expect(matchesRule(untracked, { field: 'stock', relation: 'less_than', value: 1 })).toBe(false);
    expect(
      matchesRule(subject({ variants: [{ priceAmount: 100, available: -2 }] }), {
        field: 'stock',
        relation: 'less_than',
        value: 1,
      }),
    ).toBe(true);
  });

  it('combines rules with all or any', () => {
    const summer: CollectionRule = { field: 'tag', relation: 'equals', value: 'summer' };
    const cheap: CollectionRule = { field: 'price', relation: 'less_than', value: 1_000 };

    expect(matchesRules(subject(), [summer, cheap], 'all')).toBe(false);
    expect(matchesRules(subject(), [summer, cheap], 'any')).toBe(true);
    expect(matchesRules(subject(), [], 'all')).toBe(false);
    expect(matchesRules(subject(), [], 'any')).toBe(false);
  });

  it('knows when rules read stock', () => {
    expect(rulesNeedStock([{ field: 'tag', relation: 'equals', value: 'a' }])).toBe(false);
    expect(
      rulesNeedStock([
        { field: 'tag', relation: 'equals', value: 'a' },
        { field: 'stock', relation: 'greater_than', value: 0 },
      ]),
    ).toBe(true);
  });
});

const textField = fc.constantFrom('title' as const, 'vendor' as const, 'productType' as const);
const word = fc.string({ maxLength: 8 });
const subjects = fc.record({
  title: word,
  vendor: fc.option(word, { nil: null }),
  productType: fc.option(word, { nil: null }),
  tags: fc.array(word, { maxLength: 4 }),
  variants: fc.array(
    fc.record({
      priceAmount: fc.integer({ min: 0, max: 10_000 }),
      available: fc.option(fc.integer({ min: -5, max: 20 }), { nil: null }),
    }),
    { minLength: 1, maxLength: 4 },
  ),
});
const rules: fc.Arbitrary<CollectionRule> = fc.oneof(
  fc.record({
    field: fc.constant('tag' as const),
    relation: fc.constantFrom('equals' as const, 'not_equals' as const),
    value: word,
  }),
  fc.record({
    field: textField,
    relation: fc.constantFrom(
      'equals' as const,
      'not_equals' as const,
      'contains' as const,
      'not_contains' as const,
      'starts_with' as const,
      'ends_with' as const,
    ),
    value: word,
  }),
  fc.record({
    field: fc.constantFrom('price' as const, 'stock' as const),
    relation: fc.constantFrom(
      'equals' as const,
      'not_equals' as const,
      'greater_than' as const,
      'less_than' as const,
    ),
    value: fc.integer({ min: -5, max: 10_000 }),
  }),
);

describe('the rule evaluator (properties)', () => {
  it('matches all rules exactly when each matches, and any exactly when one does', () => {
    fc.assert(
      fc.property(subjects, fc.array(rules, { minLength: 1, maxLength: 5 }), (product, list) => {
        const each = list.map((rule) => matchesRule(product, rule));
        expect(matchesRules(product, list, 'all')).toBe(each.every(Boolean));
        expect(matchesRules(product, list, 'any')).toBe(each.some(Boolean));
      }),
    );
  });

  it('negates a product’s own text and tags exactly', () => {
    fc.assert(
      fc.property(subjects, word, textField, (product, value, field) => {
        for (const [yes, no] of [
          ['equals', 'not_equals'],
          ['contains', 'not_contains'],
        ] as const) {
          expect(matchesRule(product, { field, relation: yes, value })).toBe(
            !matchesRule(product, { field, relation: no, value }),
          );
        }
        expect(matchesRule(product, { field: 'tag', relation: 'equals', value })).toBe(
          !matchesRule(product, { field: 'tag', relation: 'not_equals', value }),
        );
      }),
    );
  });

  it('ignores the case of text, and the order of rules', () => {
    fc.assert(
      fc.property(subjects, fc.array(rules, { minLength: 1, maxLength: 5 }), (product, list) => {
        const shouted: RuleSubject = {
          ...product,
          title: product.title.toUpperCase(),
          tags: product.tags.map((tag) => tag.toUpperCase()),
        };
        for (const match of ['all', 'any'] as const) {
          expect(matchesRules(shouted, list, match)).toBe(matchesRules(product, list, match));
          expect(matchesRules(product, [...list].reverse(), match)).toBe(
            matchesRules(product, list, match),
          );
        }
      }),
    );
  });
});

describe('a collection’s settings', () => {
  it('needs rules exactly when automated, and no hand-picked order then', () => {
    const rule: CollectionRule = { field: 'tag', relation: 'equals', value: 'a' };

    expect(collectionIssues({ kind: 'manual', rules: [], sortOrder: 'manual' })).toEqual([]);
    expect(collectionIssues({ kind: 'automated', rules: [rule], sortOrder: 'title_asc' })).toEqual(
      [],
    );
    expect(collectionIssues({ kind: 'manual', rules: [rule], sortOrder: 'manual' })).toEqual([
      expect.objectContaining({ path: 'rules', code: 'not_allowed' }),
    ]);
    expect(collectionIssues({ kind: 'automated', rules: [], sortOrder: 'manual' })).toEqual([
      expect.objectContaining({ path: 'rules', code: 'too_small' }),
      expect.objectContaining({ path: 'sortOrder', code: 'not_allowed' }),
    ]);
  });

  it('sorts by hand when manual and newest first when automated, by default', () => {
    expect(defaultSortOrder('manual')).toBe('manual');
    expect(defaultSortOrder('automated')).toBe('created_desc');
  });

  it('has the fields, relations and sort orders of the contract and the table', () => {
    expect(RULE_FIELDS).toEqual(COLLECTION_RULE_FIELDS);
    expect(RULE_RELATIONS).toEqual(COLLECTION_RULE_RELATIONS);
    expect(COLLECTION_SORT_ORDERS).toEqual(CONTRACT_SORT_ORDERS);
    expect(COLLECTION_SORT_ORDERS).toEqual(TABLE_SORT_ORDERS);
  });
});
