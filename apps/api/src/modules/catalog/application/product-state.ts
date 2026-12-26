// How a request turns a product into its next state (CAT-001, CAT-002, CAT-003): the fields as
// given, the description sanitized, the tags kept once, the options checked, the variants either
// as listed or following the options, and the media as ready images of the library. Every problem
// is collected, so that the merchant sees them all at once.
import type { FieldIssue, Uuid } from '@sb/core';

import { normalizeTags, optionIssues } from '../domain/product-rules.ts';
import {
  canonicalValues,
  combinationCount,
  followOptions,
  type OptionSpec,
  variantIssues,
  variantTitle,
} from '../domain/variant-matrix.ts';
import type {
  CatalogDependencies,
  InventoryPolicy,
  ProductState,
  ProductStatus,
  VariantFields,
  VariantRecord,
} from './ports.ts';

/** A variant as a request lists it: with `id` an existing one, whose omitted fields stay. */
export interface VariantChange {
  readonly id?: Uuid;
  readonly optionValues?: readonly string[];
  readonly sku?: string | null;
  readonly barcode?: string | null;
  readonly priceAmount?: number;
  readonly compareAtAmount?: number | null;
  readonly costAmount?: number | null;
  readonly taxable?: boolean;
  readonly requiresShipping?: boolean;
  readonly weightGrams?: number | null;
  readonly inventoryTracked?: boolean;
  readonly inventoryPolicy?: InventoryPolicy;
  readonly lowStockThreshold?: number | null;
  readonly mediaId?: Uuid | null;
}

/** What a request changes; omitted fields stay as they are. */
export interface ProductChanges {
  readonly title?: string;
  readonly handle?: string;
  readonly descriptionHtml?: string;
  readonly status?: ProductStatus;
  readonly publishAt?: Date | null;
  readonly vendor?: string | null;
  readonly productType?: string | null;
  readonly tags?: readonly string[];
  readonly seoTitle?: string | null;
  readonly seoDescription?: string | null;
  readonly templateSuffix?: string | null;
  readonly options?: readonly OptionSpec[];
  readonly variants?: readonly VariantChange[];
  readonly mediaIds?: readonly Uuid[];
}

/** A variant's fields when nothing else gives them. */
const DEFAULT_VARIANT_FIELDS: VariantFields = Object.freeze({
  sku: null,
  barcode: null,
  priceAmount: 0,
  compareAtAmount: null,
  costAmount: null,
  taxable: true,
  requiresShipping: true,
  weightGrams: null,
  inventoryTracked: true,
  inventoryPolicy: 'deny',
  lowStockThreshold: null,
  mediaId: null,
});

/** A new variant's fields: the selling terms of the product's first variant, nothing that names one item. */
function templateOf(variants: readonly VariantRecord[]): VariantFields {
  const first = variants[0];
  if (first === undefined) return DEFAULT_VARIANT_FIELDS;
  return {
    ...DEFAULT_VARIANT_FIELDS,
    priceAmount: first.priceAmount,
    compareAtAmount: first.compareAtAmount,
    costAmount: first.costAmount,
    taxable: first.taxable,
    requiresShipping: first.requiresShipping,
    weightGrams: first.weightGrams,
    inventoryTracked: first.inventoryTracked,
    inventoryPolicy: first.inventoryPolicy,
    lowStockThreshold: first.lowStockThreshold,
  };
}

/** The fields of `change` over `base`. */
function merged(base: VariantFields, change: VariantChange): VariantFields {
  // `undefined` is a field not given; `null` clears one.
  const pick = <K extends keyof VariantFields>(key: K): VariantFields[K] => {
    const value: VariantChange[K] = change[key];
    // Verified boundary: VariantChange has VariantFields' keys and types, each optional.
    return value === undefined ? base[key] : (value as VariantFields[K]);
  };
  return {
    sku: pick('sku'),
    barcode: pick('barcode'),
    priceAmount: pick('priceAmount'),
    compareAtAmount: pick('compareAtAmount'),
    costAmount: pick('costAmount'),
    taxable: pick('taxable'),
    requiresShipping: pick('requiresShipping'),
    weightGrams: pick('weightGrams'),
    inventoryTracked: pick('inventoryTracked'),
    inventoryPolicy: pick('inventoryPolicy'),
    lowStockThreshold: pick('lowStockThreshold'),
    mediaId: pick('mediaId'),
  };
}

function issue(path: string, code: string, message: string): FieldIssue {
  return { path, code, message };
}

export interface NextState {
  readonly state: Omit<ProductState, 'handle'>;
  readonly issues: readonly FieldIssue[];
  /** Whether the media changed: they must then be ready images, locked against deletion. */
  readonly mediaChanged: boolean;
}

/**
 * The product after `changes`, without its handle (the use case settles it), or the problems.
 * `current` is the product as stored, or `null` for a new one. The media are checked by the caller,
 * which locks them (`checkMedia`).
 */
export function nextState(
  deps: Pick<CatalogDependencies, 'ids' | 'richText' | 'maxVariants'>,
  current: ProductState | null,
  changes: ProductChanges,
  now: Date,
): NextState {
  const issues: FieldIssue[] = [];
  const previousOptions = current?.options ?? [];
  const previousVariants = current?.variants ?? [];
  const options = changes.options ?? previousOptions;
  issues.push(...optionIssues(options));

  const mediaIds = changes.mediaIds ?? current?.mediaIds ?? [];
  const seenMedia = new Set<Uuid>();
  mediaIds.forEach((id, index) => {
    if (seenMedia.has(id)) {
      issues.push(issue(`media[${String(index)}]`, 'duplicate', 'The image is listed already.'));
    }
    seenMedia.add(id);
  });

  let variants: VariantRecord[];
  if (changes.variants !== undefined) {
    variants = listedVariants(deps, options, previousVariants, changes.variants, seenMedia, issues);
  } else if (changes.options !== undefined || current === null) {
    // The variants follow the options: every combination, keeping those that still fit.
    if (combinationCount(options) > deps.maxVariants) {
      issues.push(
        issue(
          'options',
          'too_big',
          `The options make more than ${String(deps.maxVariants)} variants.`,
        ),
      );
      variants = [];
    } else {
      const byId = new Map(previousVariants.map((variant) => [variant.id, variant]));
      const template = templateOf(previousVariants);
      variants = followOptions(previousOptions, options, previousVariants).map(
        ({ from, optionValues }, index) => {
          const kept = from === null ? undefined : byId.get(from);
          const fields = kept ?? template;
          return {
            ...fields,
            id: kept?.id ?? deps.ids.next(),
            title: variantTitle(optionValues),
            optionValues,
            position: index + 1,
            // An image the product no longer shows is no longer the variant's.
            mediaId:
              fields.mediaId !== null && seenMedia.has(fields.mediaId) ? fields.mediaId : null,
          };
        },
      );
    }
  } else {
    variants = previousVariants.map((variant) => ({
      ...variant,
      mediaId: variant.mediaId !== null && seenMedia.has(variant.mediaId) ? variant.mediaId : null,
    }));
  }

  const status = changes.status ?? current?.status ?? 'draft';
  issues.push(...scheduleIssues(changes.publishAt, current?.publishAt ?? null, status, now));
  return {
    state: {
      title: changes.title ?? current?.title ?? '',
      descriptionHtml:
        changes.descriptionHtml === undefined
          ? (current?.descriptionHtml ?? '')
          : deps.richText.sanitize(changes.descriptionHtml),
      status,
      vendor: emptyAsNull(changes.vendor, current?.vendor),
      productType: emptyAsNull(changes.productType, current?.productType),
      tags: changes.tags === undefined ? (current?.tags ?? []) : normalizeTags(changes.tags),
      seoTitle: emptyAsNull(changes.seoTitle, current?.seoTitle),
      seoDescription: emptyAsNull(changes.seoDescription, current?.seoDescription),
      templateSuffix: emptyAsNull(changes.templateSuffix, current?.templateSuffix),
      // First published when it first becomes active; kept when archived or made a draft again.
      publishedAt: current?.publishedAt ?? (status === 'active' ? now : null),
      publishAt:
        status === 'draft'
          ? changes.publishAt === undefined
            ? (current?.publishAt ?? null)
            : changes.publishAt
          : null,
      options,
      variants,
      mediaIds,
    },
    issues,
    mediaChanged: changes.mediaIds !== undefined,
  };
}

/** Only a draft waits for its time, and the time is ahead (CAT-012). The one it has can be sent again. */
function scheduleIssues(
  given: Date | null | undefined,
  current: Date | null,
  status: ProductStatus,
  now: Date,
): readonly FieldIssue[] {
  if (given === undefined || given === null || given.getTime() === current?.getTime()) return [];
  if (status !== 'draft') {
    return [issue('publishAt', 'not_allowed', 'Only a draft is published later.')];
  }
  return given > now ? [] : [issue('publishAt', 'not_future', 'The time has passed.')];
}

/** A given text, an empty one as `null`; the current value when not given. */
function emptyAsNull(
  given: string | null | undefined,
  current: string | null | undefined,
): string | null {
  if (given === undefined) return current ?? null;
  return given === null || given === '' ? null : given;
}

/** The variants as the request lists them, or the problems with them in `issues`. */
function listedVariants(
  deps: Pick<CatalogDependencies, 'ids' | 'maxVariants'>,
  options: readonly OptionSpec[],
  previous: readonly VariantRecord[],
  listed: readonly VariantChange[],
  productMedia: ReadonlySet<Uuid>,
  issues: FieldIssue[],
): VariantRecord[] {
  const byId = new Map(previous.map((variant) => [variant.id, variant]));
  const template = templateOf(previous);
  const usedIds = new Set<Uuid>();
  const resolved: {
    change: VariantChange;
    base: VariantRecord | null;
    values: readonly string[];
  }[] = [];
  let usable = true;

  for (const [index, change] of listed.entries()) {
    const at = `variants[${String(index)}]`;
    let base: VariantRecord | null = null;
    if (change.id !== undefined) {
      const found = byId.get(change.id);
      if (found === undefined) {
        issues.push(issue(`${at}.id`, 'invalid', 'Not a variant of this product.'));
        usable = false;
        continue;
      }
      if (usedIds.has(change.id)) {
        issues.push(issue(`${at}.id`, 'duplicate', 'The variant is listed already.'));
        usable = false;
        continue;
      }
      usedIds.add(change.id);
      base = found;
    }
    const values = change.optionValues ?? base?.optionValues ?? (options.length === 0 ? [] : null);
    if (values === null) {
      issues.push(
        issue(`${at}.optionValues`, 'required', 'A new variant needs its option values.'),
      );
      usable = false;
      continue;
    }
    resolved.push({ change, base, values });
  }
  if (!usable) return [];

  const found = variantIssues(
    options,
    resolved.map(({ values }) => ({ optionValues: values })),
    deps.maxVariants,
  );
  if (found.length > 0) {
    issues.push(...found);
    return [];
  }

  return resolved.map(({ change, base, values }, index) => {
    // Checked above: every value is one of its option's.
    const optionValues = canonicalValues(options, values) ?? [...values];
    const fields = merged(base ?? template, change);
    let { mediaId } = fields;
    if (mediaId !== null && !productMedia.has(mediaId)) {
      if (change.mediaId === undefined) {
        // Kept from before, but the product no longer shows the image.
        mediaId = null;
      } else {
        issues.push(
          issue(
            `variants[${String(index)}].mediaId`,
            'invalid',
            'A variant’s image is one of the product’s media.',
          ),
        );
      }
    }
    return {
      ...fields,
      mediaId,
      id: base?.id ?? deps.ids.next(),
      title: variantTitle(optionValues),
      optionValues,
      position: index + 1,
    };
  });
}
