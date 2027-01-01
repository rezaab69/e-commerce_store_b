// The collection editor's values (CAT-004, CAT-005; P2.6.3): rules as merchants write them, prices
// in the store's currency, and the request the API takes.
import type {
  COLLECTION_KINDS,
  COLLECTION_RULE_FIELDS,
  COLLECTION_RULE_RELATIONS,
  COLLECTION_RULES_MATCH,
  COLLECTION_SORT_ORDERS,
  CollectionRule,
} from '@sb/contracts';
import type { CurrencyCode } from '@sb/core';
import { groupedAmountInputOf, parseAmountInput } from '@sb/i18n';
import type { z } from 'zod';

import type { Collection } from '../api.ts';
import { suffixOf, type TemplateChoice, templateChoiceOf } from '../themes/template-field.tsx';

export type RuleField = (typeof COLLECTION_RULE_FIELDS)[number];
export type RuleRelation = (typeof COLLECTION_RULE_RELATIONS)[number];
type Rule = z.output<typeof CollectionRule>;

const TEXT_RELATIONS = [
  'equals',
  'not_equals',
  'contains',
  'not_contains',
  'starts_with',
  'ends_with',
] as const satisfies readonly RuleRelation[];
const NUMBER_RELATIONS = [
  'equals',
  'not_equals',
  'greater_than',
  'less_than',
] as const satisfies readonly RuleRelation[];

/** The relations each field takes (API design §10.2). */
export const RELATIONS: Readonly<Record<RuleField, readonly RuleRelation[]>> = {
  tag: ['equals', 'not_equals'],
  title: TEXT_RELATIONS,
  vendor: TEXT_RELATIONS,
  productType: TEXT_RELATIONS,
  price: NUMBER_RELATIONS,
  stock: NUMBER_RELATIONS,
};

export interface RuleValues {
  readonly field: RuleField;
  readonly relation: RuleRelation;
  readonly value: string;
}

export interface CollectionValues {
  readonly title: string;
  readonly handle: string;
  readonly descriptionHtml: string;
  readonly kind: (typeof COLLECTION_KINDS)[number];
  readonly published: boolean;
  readonly sortOrder: (typeof COLLECTION_SORT_ORDERS)[number];
  readonly rulesMatch: (typeof COLLECTION_RULES_MATCH)[number];
  readonly rules: readonly RuleValues[];
  readonly imageId: string | null;
  readonly template: TemplateChoice;
  readonly seoTitle: string;
  readonly seoDescription: string;
}

interface MoneyConventions {
  readonly locale: string;
  readonly currency: CurrencyCode;
}

export interface CollectionIssue {
  readonly path: string;
  readonly code: 'required' | 'invalid_amount' | 'invalid_quantity' | 'invalid_value';
}

/** A new collection: manual, unpublished, in the merchant's order. */
export function emptyCollectionValues(): CollectionValues {
  return {
    title: '',
    handle: '',
    descriptionHtml: '',
    kind: 'manual',
    published: false,
    sortOrder: 'manual',
    rulesMatch: 'all',
    rules: [{ field: 'tag', relation: 'equals', value: '' }],
    imageId: null,
    template: 'usual',
    seoTitle: '',
    seoDescription: '',
  };
}

const STOCK = /^-?\d{1,10}$/u;

/** The rules the API takes, or the issues by field. */
export function rulesOf(
  values: readonly RuleValues[],
  { locale, currency }: MoneyConventions,
):
  | { readonly ok: true; readonly rules: Rule[] }
  | { readonly ok: false; readonly issues: CollectionIssue[] } {
  const issues: CollectionIssue[] = [];
  const rules = values.flatMap((rule, index): Rule[] => {
    const at = (field: 'value' | 'relation') => `rules.${String(index)}.${field}`;
    if (!RELATIONS[rule.field].includes(rule.relation)) {
      issues.push({ path: at('relation'), code: 'invalid_value' });
      return [];
    }
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- STOCK is anchored, without nested repetition, at most 11 characters
    const text = rule.value.trim();
    if (text === '') {
      issues.push({ path: at('value'), code: 'required' });
      return [];
    }
    if (rule.field === 'price') {
      const amount = parseAmountInput(text, currency, locale);
      if (amount === null) issues.push({ path: at('value'), code: 'invalid_amount' });
      return amount === null ? [] : [{ ...rule, value: amount } as Rule];
    }
    if (rule.field === 'stock') {
      if (!STOCK.test(text)) issues.push({ path: at('value'), code: 'invalid_quantity' });
      return STOCK.test(text) ? [{ ...rule, value: Number(text) } as Rule] : [];
    }
    // Verified boundary: the relation was checked against the field above.
    return [{ ...rule, value: text } as Rule];
  });
  return issues.length === 0 ? { ok: true, rules } : { ok: false, issues };
}

export function valuesOfCollection(
  collection: Collection,
  { locale, currency }: MoneyConventions,
): CollectionValues {
  return {
    title: collection.title,
    handle: collection.handle,
    descriptionHtml: collection.descriptionHtml,
    kind: collection.kind,
    published: collection.published,
    sortOrder: collection.sortOrder,
    rulesMatch: collection.rulesMatch,
    rules: collection.rules.map((rule) => ({
      field: rule.field,
      relation: rule.relation,
      value:
        rule.field === 'price'
          ? groupedAmountInputOf(rule.value, currency, locale)
          : String(rule.value),
    })),
    imageId: collection.image?.id ?? null,
    template: templateChoiceOf(collection.templateSuffix),
    seoTitle: collection.seo.title ?? '',
    seoDescription: collection.seo.description ?? '',
  };
}

function orNull(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === '' ? null : trimmed;
}

export interface CollectionBody {
  readonly title: string;
  readonly handle?: string;
  readonly descriptionHtml: string;
  readonly published: boolean;
  readonly sortOrder: CollectionValues['sortOrder'];
  readonly rulesMatch?: CollectionValues['rulesMatch'];
  readonly rules?: Rule[];
  readonly imageId: string | null;
  readonly templateSuffix: string | null;
  readonly seo: { readonly title: string | null; readonly description: string | null };
}

/** The request for the values: rules only for an automated collection. */
export function requestOfCollection(
  values: CollectionValues,
  conventions: MoneyConventions,
):
  | { readonly ok: true; readonly body: CollectionBody }
  | { readonly ok: false; readonly issues: CollectionIssue[] } {
  const issues: CollectionIssue[] = [];
  if (values.title.trim() === '') issues.push({ path: 'title', code: 'required' });
  let rules: Rule[] = [];
  if (values.kind === 'automated') {
    if (values.rules.length === 0) issues.push({ path: 'rules', code: 'required' });
    const read = rulesOf(values.rules, conventions);
    if (read.ok) rules = read.rules;
    else issues.push(...read.issues);
  }
  if (issues.length > 0) return { ok: false, issues };
  const handle = values.handle.trim();
  return {
    ok: true,
    body: {
      title: values.title.trim(),
      ...(handle === '' ? {} : { handle }),
      descriptionHtml: values.descriptionHtml,
      published: values.published,
      sortOrder: values.sortOrder,
      ...(values.kind === 'automated' ? { rulesMatch: values.rulesMatch, rules } : {}),
      imageId: values.imageId,
      templateSuffix: suffixOf(values.template),
      seo: { title: orNull(values.seoTitle), description: orNull(values.seoDescription) },
    },
  };
}
