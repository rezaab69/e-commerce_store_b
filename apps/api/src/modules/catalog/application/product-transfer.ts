// Products moved in and out of the catalog in bulk (CAT-008; P2-WP7), for the bulk module's
// imports and exports. An import names its product by handle: a product with that handle, case
// aside, is updated, otherwise one is created. Its variants replace the product's; each keeps the
// identity of the variant with its SKU, or else with its option values, so that stock and orders
// stay with it. Fields an import leaves out keep their values. A product an import would not
// change is not written: importing a file twice changes nothing the second time. Each call runs in
// the caller's unit of work and calls no network, like every product use case.
import {
  type AppError,
  appError,
  ok,
  omit,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import type { OptionSpec } from '../domain/variant-matrix.ts';
import type {
  CatalogImage,
  ProductListQuery,
  ProductState,
  ProductSummaryRecord,
  VariantRecord,
} from './ports.ts';
import { nextState, type ProductChanges, type VariantChange } from './product-state.ts';
import { CatalogUseCase, handleTaken } from './use-case-base.ts';

/** A variant as an import lists it: without an identifier, which the import finds. */
export type ImportedVariant = Omit<VariantChange, 'id'>;

/** A product as an import gives it. Omitted fields keep their values, or take their defaults. */
export interface ProductImport extends Omit<ProductChanges, 'handle' | 'variants'> {
  readonly handle: string;
  /** Every variant of the product, in order; omitted, the variants stay as they are. */
  readonly variants?: readonly ImportedVariant[];
}

export interface ImportOutcome {
  readonly kind: 'created' | 'updated' | 'unchanged';
  readonly productId: Uuid;
  /** The product's variants as they are now, in their order. */
  readonly variantIds: readonly Uuid[];
}

const idsOf = (product: { readonly variants: readonly { readonly id: Uuid }[] }): Uuid[] =>
  product.variants.map(({ id }) => id);

const sameValues = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length &&
  left.every((value, index) => value.toLowerCase() === right[index]?.toLowerCase());

/**
 * The existing variant each listed one continues: first by SKU, then, for those left, by option
 * values. Each existing variant is continued at most once.
 */
function matchVariants(
  current: readonly VariantRecord[],
  listed: readonly ImportedVariant[],
): VariantChange[] {
  const taken = new Set<Uuid>();
  const ids: (Uuid | undefined)[] = listed.map((variant) => {
    if (variant.sku === undefined || variant.sku === null || variant.sku === '') return undefined;
    const found = current.find(({ id, sku }) => !taken.has(id) && sku === variant.sku);
    if (found !== undefined) taken.add(found.id);
    return found?.id;
  });
  return listed.map((variant, index) => {
    let id = ids[index];
    if (id === undefined && variant.optionValues !== undefined) {
      const values = variant.optionValues;
      const found = current.find(
        (candidate) => !taken.has(candidate.id) && sameValues(candidate.optionValues, values),
      );
      if (found !== undefined) {
        taken.add(found.id);
        id = found.id;
      }
    }
    return id === undefined ? { ...variant } : { ...variant, id };
  });
}

/** What a comparison of two states looks at: everything an import can change. */
function comparable(state: Omit<ProductState, 'handle' | 'publishedAt' | 'publishAt'>): string {
  return JSON.stringify([
    state.title,
    state.descriptionHtml,
    state.status,
    state.vendor,
    state.productType,
    state.tags,
    state.seoTitle,
    state.seoDescription,
    state.options.map(({ name, values }) => [name, values]),
    state.variants.map((variant) => [
      variant.id,
      variant.title,
      variant.optionValues,
      variant.position,
      variant.sku,
      variant.barcode,
      variant.priceAmount,
      variant.compareAtAmount,
      variant.costAmount,
      variant.taxable,
      variant.requiresShipping,
      variant.weightGrams,
      variant.inventoryTracked,
      variant.inventoryPolicy,
      variant.lowStockThreshold,
      variant.mediaId,
    ]),
    state.mediaIds,
  ]);
}

export class ImportProduct extends CatalogUseCase {
  /** Behind `products:write`, checked when the import was created. */
  async execute(storeId: Uuid, product: ProductImport): Promise<Result<ImportOutcome, AppError>> {
    const repository = this.deps.products();
    const existingId = await repository.idOfHandle(product.handle);
    const current = existingId === null ? null : await repository.find(existingId);
    const { handle, variants: listed, ...fields } = product;
    const changes: ProductChanges = {
      ...fields,
      ...(listed === undefined
        ? {}
        : { variants: current === null ? listed : matchVariants(current.variants, listed) }),
    };
    const now = this.deps.clock.now();
    const next = nextState(this.deps, current, changes, now);
    const { state, mediaChanged } = next;
    const issues =
      current === null && state.title.trim() === ''
        ? [
            { path: 'title', code: 'required', message: 'A new product needs a title.' },
            ...next.issues,
          ]
        : next.issues;
    if (issues.length > 0) return { ok: false, error: validationError(issues) };
    if (current === null || mediaChanged) {
      const mediaIssues = await this.mediaIssues(state.mediaIds);
      if (mediaIssues.length > 0) return { ok: false, error: validationError(mediaIssues) };
    }

    if (current === null) {
      const created = await this.insert(storeId, state, handle);
      return created.ok
        ? ok({ kind: 'created', productId: created.value.id, variantIds: idsOf(created.value) })
        : created;
    }
    if (comparable(state) === comparable(current)) {
      return ok({ kind: 'unchanged', productId: current.id, variantIds: idsOf(current) });
    }
    // Found by its handle: the product keeps it as it is written.
    const saved = await repository.save(
      current.id,
      current.version,
      { ...state, handle: current.handle },
      now,
    );
    if (saved === 'handle_taken') return { ok: false, error: handleTaken() };
    if (saved === 'version_conflict') {
      return {
        ok: false,
        error: appError('conflict', 'The product changed while it was imported.'),
      };
    }
    await this.deps.events.record(
      'updated',
      { id: current.id, handle: current.handle, status: state.status },
      now,
    );
    const view = await this.saved(current.id);
    return view.ok
      ? ok({ kind: 'updated', productId: current.id, variantIds: idsOf(view.value) })
      : view;
  }
}

/** The export's filters: the product list's, without its paging and sort. */
export type ExportFilters = Omit<ProductListQuery, 'limit' | 'sort' | 'after'>;

/** An image as an export writes it: its identifier and where it is delivered. */
interface ExportedImage {
  readonly id: Uuid;
  readonly alt: string | null;
  /** The largest rendition, or `null` while the image has none. */
  readonly url: string | null;
}

export interface ExportedProduct extends Omit<
  ProductSummaryRecord,
  'variantCount' | 'minPriceAmount' | 'maxPriceAmount'
> {
  readonly options: readonly OptionSpec[];
  readonly variants: readonly VariantRecord[];
  readonly images: readonly ExportedImage[];
}

function exportedImage(image: CatalogImage): ExportedImage {
  const largest = image.image?.sizes.reduce<{ width: number; url: string } | null>(
    (best, size) => (best === null || size.width > best.width ? size : best),
    null,
  );
  return { id: image.id, alt: image.alt, url: largest?.url ?? null };
}

export class ExportProducts extends CatalogUseCase {
  /** Behind `products:read`: the next `limit` products after `after`, oldest first. */
  async page(
    filters: ExportFilters,
    after: ProductListQuery['after'],
    limit: number,
  ): Promise<readonly ExportedProduct[]> {
    const repository = this.deps.products();
    const summaries = await repository.list({
      ...filters,
      limit,
      sort: { field: 'createdAt', direction: 'asc' },
      after,
    });
    if (summaries.length === 0) return [];
    const ids = summaries.map(({ id }) => id);
    const variants = await repository.variantsOf(ids);
    const media = await repository.mediaOf(ids);
    const images = await this.deps.media.images([...media.values()].flat());
    return summaries.map((record) => {
      const summary = omit(record, ['variantCount', 'minPriceAmount', 'maxPriceAmount']);
      return {
        ...summary,
        variants: variants.get(summary.id) ?? [],
        images: (media.get(summary.id) ?? []).flatMap((id) => {
          const image = images.get(id);
          return image === undefined ? [] : [exportedImage(image)];
        }),
      };
    });
  }
}
