// What the catalog's product use cases share (`products.ts`, `product-transfer.ts`): how a product
// is found and shown, how its media are checked, and how a new one is stored under a free handle.
import {
  type AppError,
  appError,
  type FieldIssue,
  notFoundError,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

import { handleFromTitle, nextFreeHandle } from '../domain/handles.ts';
import type { CatalogDependencies, CatalogImage, ProductRecord, ProductState } from './ports.ts';

/** A product with the images of its media, in order; media deleted meanwhile are left out. */
export interface ProductView extends ProductRecord {
  readonly images: readonly CatalogImage[];
}

export const PRODUCT_NOT_FOUND = notFoundError('Product');

/** How often a generated handle is tried again when another product took it meanwhile. */
const HANDLE_ATTEMPTS = 5;

export function handleTaken(): AppError {
  return appError('conflict', 'Another product has this handle.', {
    issues: [{ path: 'handle', code: 'taken', message: 'Another product has this handle.' }],
  });
}

export abstract class CatalogUseCase {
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
