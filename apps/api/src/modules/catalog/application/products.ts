// The catalog's product use cases (CAT-001 to CAT-003, CAT-009; API design §10.2). They run in the
// store's unit of work, which the tenant interceptor opened after checking `products:read`,
// `products:write` or `products:delete`; none calls the network. Each change records its
// `product.*` event in the same unit (API design §11.2), so subscribers see exactly what committed.
import {
  type AppError,
  appError,
  type FieldIssue,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import type { MediaReferenceCounter } from '../../media/index.ts';
import { handleFromTitle, nextFreeHandle } from '../domain/handles.ts';
import type {
  CatalogDependencies,
  CatalogImage,
  ProductListQuery,
  ProductRecord,
  ProductState,
  ProductStatus,
  ProductSummaryRecord,
  VariantRecord,
} from './ports.ts';
import { nextState, type ProductChanges } from './product-state.ts';

const PRODUCT_NOT_FOUND = notFoundError('Product');

/** How often a generated handle is tried again when another product took it meanwhile. */
const HANDLE_ATTEMPTS = 5;

/** A product with the images of its media, in order; media deleted meanwhile are left out. */
export interface ProductView extends ProductRecord {
  readonly images: readonly CatalogImage[];
}

export interface ProductSummaryView extends ProductSummaryRecord {
  readonly featuredImage: CatalogImage | null;
  /** With `expand=variants`. */
  readonly variants?: readonly VariantRecord[];
  /** With `expand=media`. */
  readonly images?: readonly CatalogImage[];
}

/** `conflict`: the product changed since the version the caller read; `current` is how it is. */
type ProductUpdate =
  | { readonly kind: 'updated'; readonly product: ProductView }
  | { readonly kind: 'conflict'; readonly current: ProductView };

type ProductDeletion =
  { readonly kind: 'deleted' } | { readonly kind: 'conflict'; readonly current: ProductView };

interface ListExpansion {
  readonly variants: boolean;
  readonly media: boolean;
}

function handleTaken(): AppError {
  return appError('conflict', 'Another product has this handle.', {
    issues: [{ path: 'handle', code: 'taken', message: 'Another product has this handle.' }],
  });
}

abstract class CatalogUseCase {
  protected readonly deps: CatalogDependencies;

  constructor(deps: CatalogDependencies) {
    this.deps = deps;
  }

  protected async view(record: ProductRecord): Promise<ProductView> {
    const images = await this.deps.media.images(record.mediaIds);
    return {
      ...record,
      images: record.mediaIds.flatMap((id) => {
        const image = images.get(id);
        return image === undefined ? [] : [image];
      }),
    };
  }

  protected async found(productId: Uuid): Promise<Result<ProductView, AppError>> {
    const record = await this.deps.products().find(productId);
    return record === null ? { ok: false, error: PRODUCT_NOT_FOUND } : ok(await this.view(record));
  }

  /** The product as just saved, after telling the variant listeners about its variants. */
  protected async saved(productId: Uuid): Promise<Result<ProductView, AppError>> {
    const product = await this.found(productId);
    if (product.ok) {
      await this.deps.variantListeners.saved(product.value.variants.map(({ id }) => id));
    }
    return product;
  }

  /**
   * Problems with media a product starts to show: each must be a ready image of the library. Those
   * that are stay locked against deletion until the unit ends.
   */
  protected async mediaIssues(mediaIds: readonly Uuid[]): Promise<FieldIssue[]> {
    if (mediaIds.length === 0) return [];
    const usable = await this.deps.media.usableImages(mediaIds);
    return mediaIds.flatMap((id, index) =>
      usable.has(id)
        ? []
        : [
            {
              path: `media[${String(index)}]`,
              code: 'invalid',
              message: 'Not a ready image of the media library.',
            },
          ],
    );
  }

  /**
   * Stores a new product under `handle`, or under a free handle made from its title. A handle given
   * by the merchant that is taken answers 409; a generated one is tried again.
   */
  protected async insert(
    storeId: Uuid,
    state: Omit<ProductState, 'handle'>,
    handle: string | undefined,
  ): Promise<Result<ProductView, AppError>> {
    const limit = await this.deps.limits.allowsMore(storeId, await this.deps.products().count(), 1);
    if (!limit.ok) return limit;
    const repository = this.deps.products();
    const id = this.deps.ids.next();
    const now = this.deps.clock.now();
    for (let attempt = 0; attempt < HANDLE_ATTEMPTS; attempt += 1) {
      let chosen: string;
      if (handle === undefined) {
        const base = handleFromTitle(state.title);
        chosen = nextFreeHandle(base, await repository.handlesLike(base));
      } else {
        if (await repository.handleTaken(handle, null)) return { ok: false, error: handleTaken() };
        chosen = handle;
      }
      const outcome = await repository.insert(id, { ...state, handle: chosen }, now);
      if (outcome === 'saved') {
        await this.deps.events.record('created', { id, handle: chosen, status: state.status }, now);
        return this.saved(id);
      }
      if (handle !== undefined) break;
    }
    return { ok: false, error: handleTaken() };
  }
}

class CreateProduct extends CatalogUseCase {
  /** Behind `products:write`. Without options the product has one default variant. */
  async execute(
    storeId: Uuid,
    changes: ProductChanges & { readonly title: string },
  ): Promise<Result<ProductView, AppError>> {
    const { state, issues } = nextState(this.deps, null, changes, this.deps.clock.now());
    if (issues.length > 0) return { ok: false, error: validationError(issues) };
    const mediaIssues = await this.mediaIssues(state.mediaIds);
    if (mediaIssues.length > 0) return { ok: false, error: validationError(mediaIssues) };
    return this.insert(storeId, state, changes.handle);
  }
}

class GetProduct extends CatalogUseCase {
  execute(productId: Uuid): Promise<Result<ProductView, AppError>> {
    return this.found(productId);
  }
}

class ListProducts extends CatalogUseCase {
  async execute(
    query: ProductListQuery,
    expand: ListExpansion,
  ): Promise<readonly ProductSummaryView[]> {
    const repository = this.deps.products();
    const summaries = await repository.list(query);
    const ids = summaries.map(({ id }) => id);
    const variants = expand.variants ? await repository.variantsOf(ids) : null;
    const media = expand.media ? await repository.mediaOf(ids) : null;
    const shown = media === null ? [] : [...media.values()].flat();
    const images = await this.deps.media.images([
      ...summaries.flatMap(({ featuredMediaId }) =>
        featuredMediaId === null ? [] : [featuredMediaId],
      ),
      ...shown,
    ]);
    return summaries.map((summary) => ({
      ...summary,
      featuredImage:
        summary.featuredMediaId === null ? null : (images.get(summary.featuredMediaId) ?? null),
      ...(variants === null ? {} : { variants: variants.get(summary.id) ?? [] }),
      ...(media === null
        ? {}
        : {
            images: (media.get(summary.id) ?? []).flatMap((id) => {
              const image = images.get(id);
              return image === undefined ? [] : [image];
            }),
          }),
    }));
  }
}

class UpdateProduct extends CatalogUseCase {
  /**
   * Behind `products:write`. Changes the product's fields, status, options, variants and media as
   * one change of its version (API design §6.2).
   */
  async execute(
    productId: Uuid,
    expectedVersion: number,
    changes: ProductChanges,
  ): Promise<Result<ProductUpdate, AppError>> {
    const repository = this.deps.products();
    const current = await repository.find(productId);
    if (current === null) return { ok: false, error: PRODUCT_NOT_FOUND };
    if (current.version !== expectedVersion) {
      return ok({ kind: 'conflict', current: await this.view(current) });
    }
    const now = this.deps.clock.now();
    const { state, issues, mediaChanged } = nextState(this.deps, current, changes, now);
    if (issues.length > 0) return { ok: false, error: validationError(issues) };
    if (mediaChanged) {
      const mediaIssues = await this.mediaIssues(state.mediaIds);
      if (mediaIssues.length > 0) return { ok: false, error: validationError(mediaIssues) };
    }
    const handle = changes.handle ?? current.handle;
    if (
      handle.toLowerCase() !== current.handle.toLowerCase() &&
      (await repository.handleTaken(handle, productId))
    ) {
      return { ok: false, error: handleTaken() };
    }
    const outcome = await repository.save(productId, expectedVersion, { ...state, handle }, now);
    if (outcome === 'handle_taken') return { ok: false, error: handleTaken() };
    if (outcome === 'version_conflict') {
      const latest = await repository.find(productId);
      return latest === null
        ? { ok: false, error: PRODUCT_NOT_FOUND }
        : ok({ kind: 'conflict', current: await this.view(latest) });
    }
    await this.deps.events.record('updated', { id: productId, handle, status: state.status }, now);
    const product = await this.saved(productId);
    return product.ok ? ok({ kind: 'updated', product: product.value }) : product;
  }
}

class DeleteProduct extends CatalogUseCase {
  /**
   * Behind `products:delete`. The product and its variants leave the catalog and its handle is free
   * again; the rows stay for the orders that refer to them.
   */
  async execute(
    productId: Uuid,
    expectedVersion: number,
  ): Promise<Result<ProductDeletion, AppError>> {
    const repository = this.deps.products();
    const current = await repository.find(productId);
    if (current === null) return { ok: false, error: PRODUCT_NOT_FOUND };
    const now = this.deps.clock.now();
    if (
      current.version === expectedVersion &&
      (await repository.softDelete(productId, expectedVersion, now))
    ) {
      await this.deps.events.record('deleted', current, now);
      return ok({ kind: 'deleted' });
    }
    const latest = current.version === expectedVersion ? await repository.find(productId) : current;
    return latest === null
      ? { ok: false, error: PRODUCT_NOT_FOUND }
      : ok({ kind: 'conflict', current: await this.view(latest) });
  }
}

interface DuplicateRequest {
  readonly title?: string;
  readonly handle?: string;
  readonly status: ProductStatus;
}

class DuplicateProduct extends CatalogUseCase {
  /**
   * Behind `products:write` (CAT-009). A new product with the original's fields, options, variants
   * and media; the variants are new, without the SKUs and barcodes that name the original's items.
   */
  async execute(
    storeId: Uuid,
    productId: Uuid,
    request: DuplicateRequest,
  ): Promise<Result<ProductView, AppError>> {
    const source = await this.deps.products().find(productId);
    if (source === null) return { ok: false, error: PRODUCT_NOT_FOUND };
    // The images are shown again, so they are locked like any the product starts to show.
    const usable = await this.deps.media.usableImages(source.mediaIds);
    const mediaIds = source.mediaIds.filter((id) => usable.has(id));
    const now = this.deps.clock.now();
    const state: Omit<ProductState, 'handle'> = {
      title: request.title ?? source.title,
      descriptionHtml: source.descriptionHtml,
      status: request.status,
      vendor: source.vendor,
      productType: source.productType,
      tags: source.tags,
      seoTitle: source.seoTitle,
      seoDescription: source.seoDescription,
      publishedAt: request.status === 'active' ? now : null,
      options: source.options,
      variants: source.variants.map((variant) => ({
        ...variant,
        id: this.deps.ids.next(),
        sku: null,
        barcode: null,
        mediaId: variant.mediaId !== null && usable.has(variant.mediaId) ? variant.mediaId : null,
      })),
      mediaIds,
    };
    return this.insert(storeId, state, request.handle);
  }
}

/**
 * How products use media (MED-003), registered with the media module: deleting an image a product
 * shows asks for confirmation, then removes it from those products, each recording
 * `product.updated`.
 */
class ProductMediaReferences implements MediaReferenceCounter {
  readonly #deps: CatalogDependencies;

  constructor(deps: CatalogDependencies) {
    this.#deps = deps;
  }

  usesOf(mediaId: Uuid): Promise<number> {
    return this.#deps.products().mediaUses(mediaId);
  }

  async release(mediaId: Uuid): Promise<void> {
    const now = this.#deps.clock.now();
    const released = await this.#deps.products().releaseMedia(mediaId, now);
    for (const product of released) await this.#deps.events.record('updated', product, now);
  }
}

export interface CatalogUseCases {
  readonly createProduct: CreateProduct;
  readonly getProduct: GetProduct;
  readonly listProducts: ListProducts;
  readonly updateProduct: UpdateProduct;
  readonly deleteProduct: DeleteProduct;
  readonly duplicateProduct: DuplicateProduct;
  readonly mediaReferences: ProductMediaReferences;
}

export function createCatalogUseCases(deps: CatalogDependencies): CatalogUseCases {
  return {
    createProduct: new CreateProduct(deps),
    getProduct: new GetProduct(deps),
    listProducts: new ListProducts(deps),
    updateProduct: new UpdateProduct(deps),
    deleteProduct: new DeleteProduct(deps),
    duplicateProduct: new DuplicateProduct(deps),
    mediaReferences: new ProductMediaReferences(deps),
  };
}
