// In-memory adapters of the catalog ports, for the use-case unit tests (testing strategy §7). The
// rich-text sanitizer is the real one. Locks, constraints, the outbox and row-level security are
// proven by the integration tests against PostgreSQL.
import {
  appError,
  createUuidV7Generator,
  type ManualClock,
  manualClock,
  ok,
  type Uuid,
} from '@sb/core';

import { DomPurifyRichTextSanitizer } from '../../../runtime/security/rich-text.ts';
import type {
  CatalogDependencies,
  CatalogImage,
  ProductEventKind,
  ProductListQuery,
  ProductRecord,
  ProductRepository,
  ProductState,
  ProductStatus,
  ProductSummaryRecord,
  ReleasedProduct,
  SaveOutcome,
  VariantRecord,
} from '../application/ports.ts';
import { type CatalogUseCases, createCatalogUseCases } from '../application/products.ts';

interface StoredProduct extends ProductRecord {
  readonly deletedAt: Date | null;
}

class InMemoryProductRepository implements ProductRepository {
  readonly rows = new Map<Uuid, StoredProduct>();
  /** The products of a collection, for the list's filter; the collections testbed sets it. */
  membersOf: (collectionId: Uuid) => ReadonlySet<Uuid> = () => new Set();

  #live(): StoredProduct[] {
    return [...this.rows.values()].filter(({ deletedAt }) => deletedAt === null);
  }

  find(id: Uuid): Promise<ProductRecord | null> {
    const row = this.rows.get(id);
    return Promise.resolve(row?.deletedAt === null ? row : null);
  }

  list(query: ProductListQuery): Promise<readonly ProductSummaryRecord[]> {
    const { field, direction } = query.sort;
    const valueOf = (row: StoredProduct): string =>
      field === 'title' ? row.title : row[field].toISOString();
    const sign = direction === 'asc' ? 1 : -1;
    const compare = (a: StoredProduct, b: StoredProduct): number =>
      sign * (valueOf(a).localeCompare(valueOf(b)) || a.id.localeCompare(b.id));
    const search = query.search?.toLowerCase() ?? null;
    const rows = this.#live()
      .filter(
        (row) =>
          (search === null ||
            row.title.toLowerCase().includes(search) ||
            row.variants.some((variant) => variant.sku?.toLowerCase().includes(search))) &&
          (query.ids === undefined || query.ids.includes(row.id)) &&
          (query.status === null || row.status === query.status) &&
          (query.vendor === null || row.vendor?.toLowerCase() === query.vendor.toLowerCase()) &&
          (query.productType === null ||
            row.productType?.toLowerCase() === query.productType.toLowerCase()) &&
          (query.tag === null || row.tags.includes(query.tag)) &&
          (query.collectionId === null || this.membersOf(query.collectionId).has(row.id)),
      )
      .sort(compare);
    const { after } = query;
    const start =
      after === null
        ? 0
        : rows.findIndex((row) => {
            const value = after.value instanceof Date ? after.value.toISOString() : after.value;
            const order =
              sign * (valueOf(row).localeCompare(value) || row.id.localeCompare(after.id));
            return order > 0;
          });
    return Promise.resolve(
      (start === -1 ? [] : rows.slice(start, start + query.limit)).map((row) => {
        const prices = row.variants.map(({ priceAmount }) => priceAmount);
        return {
          ...row,
          variantCount: row.variants.length,
          minPriceAmount: Math.min(...prices),
          maxPriceAmount: Math.max(...prices),
          featuredMediaId: row.mediaIds[0] ?? null,
        };
      }),
    );
  }

  variantsOf(productIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, readonly VariantRecord[]>> {
    return Promise.resolve(
      new Map(productIds.map((id) => [id, this.rows.get(id)?.variants ?? []])),
    );
  }

  mediaOf(productIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, readonly Uuid[]>> {
    return Promise.resolve(
      new Map(productIds.map((id) => [id, this.rows.get(id)?.mediaIds ?? []])),
    );
  }

  idOfHandle(handle: string): Promise<Uuid | null> {
    return Promise.resolve(
      this.#live().find((row) => row.handle.toLowerCase() === handle.toLowerCase())?.id ?? null,
    );
  }

  handleTaken(handle: string, except: Uuid | null): Promise<boolean> {
    return Promise.resolve(
      this.#live().some(
        (row) => row.id !== except && row.handle.toLowerCase() === handle.toLowerCase(),
      ),
    );
  }

  handlesLike(base: string): Promise<readonly string[]> {
    const prefix = `${base.toLowerCase()}-`;
    return Promise.resolve(
      this.#live()
        .map(({ handle }) => handle)
        .filter(
          (handle) =>
            handle.toLowerCase() === base.toLowerCase() ||
            (handle.toLowerCase().startsWith(prefix) && /^\d+$/u.test(handle.slice(prefix.length))),
        ),
    );
  }

  dueToPublish(now: Date, limit: number): Promise<readonly Uuid[]> {
    const due = this.#live().filter(({ publishAt }) => publishAt !== null && publishAt <= now);
    return Promise.resolve(due.slice(0, limit).map(({ id }) => id));
  }

  count(): Promise<number> {
    return Promise.resolve(this.#live().length);
  }

  insert(id: Uuid, state: ProductState, now: Date): Promise<'saved' | 'handle_taken'> {
    if (this.#live().some((row) => row.handle.toLowerCase() === state.handle.toLowerCase())) {
      return Promise.resolve('handle_taken');
    }
    this.rows.set(id, {
      ...state,
      id,
      version: 1,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });
    return Promise.resolve('saved');
  }

  save(id: Uuid, expectedVersion: number, state: ProductState, now: Date): Promise<SaveOutcome> {
    const row = this.rows.get(id);
    if (row?.deletedAt !== null || row.version !== expectedVersion) {
      return Promise.resolve('version_conflict');
    }
    if (
      this.#live().some(
        (other) => other.id !== id && other.handle.toLowerCase() === state.handle.toLowerCase(),
      )
    ) {
      return Promise.resolve('handle_taken');
    }
    this.rows.set(id, { ...row, ...state, version: row.version + 1, updatedAt: now });
    return Promise.resolve('saved');
  }

  softDelete(id: Uuid, expectedVersion: number, now: Date): Promise<boolean> {
    const row = this.rows.get(id);
    if (row?.deletedAt !== null || row.version !== expectedVersion) return Promise.resolve(false);
    this.rows.set(id, { ...row, deletedAt: now, version: row.version + 1, updatedAt: now });
    return Promise.resolve(true);
  }

  mediaUses(mediaId: Uuid): Promise<number> {
    return Promise.resolve(this.#live().filter((row) => row.mediaIds.includes(mediaId)).length);
  }

  releaseMedia(mediaId: Uuid, now: Date): Promise<readonly ReleasedProduct[]> {
    const released: ReleasedProduct[] = [];
    for (const row of this.#live()) {
      if (!row.mediaIds.includes(mediaId)) continue;
      this.rows.set(row.id, {
        ...row,
        mediaIds: row.mediaIds.filter((id) => id !== mediaId),
        variants: row.variants.map((variant) =>
          variant.mediaId === mediaId ? { ...variant, mediaId: null } : variant,
        ),
        version: row.version + 1,
        updatedAt: now,
      });
      released.push({ id: row.id, handle: row.handle, status: row.status });
    }
    return Promise.resolve(released);
  }
}

interface RecordedEvent {
  readonly kind: ProductEventKind;
  readonly productId: Uuid;
  readonly handle: string;
  readonly status: ProductStatus;
}

export interface CatalogTestbed {
  readonly useCases: CatalogUseCases;
  readonly clock: ManualClock;
  readonly products: InMemoryProductRepository;
  /** Ready images of the media library, by identifier. */
  readonly images: Map<Uuid, CatalogImage>;
  readonly events: RecordedEvent[];
  /** What the variant listeners heard, one list of variant ids per save. */
  readonly savedVariants: Uuid[][];
  /** The store's product limit; `null` without one. */
  limit: number | null;
  /** The addresses that changed, as the content module hears of them. */
  readonly moves: { readonly from: string; readonly to: string }[];
  /** A new ready image of the library. */
  addImage(): Uuid;
}

export const TEST_STORE = '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e0f' as Uuid;

export function catalogTestbed(options: { maxVariants?: number } = {}): CatalogTestbed {
  const clock = manualClock(new Date('2026-12-09T10:00:00.000Z'));
  const ids = createUuidV7Generator();
  const products = new InMemoryProductRepository();
  const images = new Map<Uuid, CatalogImage>();
  const events: RecordedEvent[] = [];
  const savedVariants: Uuid[][] = [];
  const pick = (wanted: readonly Uuid[]): ReadonlyMap<Uuid, CatalogImage> =>
    new Map(
      wanted.flatMap((id) => {
        const image = images.get(id);
        return image === undefined ? [] : [[id, image] as const];
      }),
    );
  const bed: CatalogTestbed = {
    clock,
    products,
    images,
    events,
    savedVariants,
    limit: null,
    moves: [],
    addImage: () => {
      const id = ids.next();
      images.set(id, {
        id,
        alt: null,
        width: 800,
        height: 600,
        image: {
          thumbnailUrl: `https://img.test/${id}/thumb`,
          sizes: [{ width: 640, url: `https://img.test/${id}/640` }],
        },
      });
      return id;
    },
    useCases: createCatalogUseCases({
      clock,
      ids,
      products: () => products,
      media: {
        usableImages: (wanted) => Promise.resolve(pick(wanted)),
        images: (wanted) => Promise.resolve(pick(wanted)),
      },
      richText: new DomPurifyRichTextSanitizer(),
      events: {
        record: (kind, product) => {
          events.push({
            kind,
            productId: product.id,
            handle: product.handle,
            status: product.status,
          });
          return Promise.resolve();
        },
      },
      limits: {
        allowsMore: (_storeId, count, adding) =>
          Promise.resolve(
            bed.limit !== null && count + adding > bed.limit
              ? {
                  ok: false,
                  error: appError('plan_limit_exceeded', 'The plan allows no more products.'),
                }
              : ok(undefined),
          ),
      },
      moved: (moved) => {
        bed.moves.push(...moved);
        return Promise.resolve();
      },
      variantListeners: {
        saved: (variantIds) => {
          savedVariants.push([...variantIds]);
          return Promise.resolve();
        },
      },
      maxVariants: options.maxVariants ?? 100,
    } satisfies CatalogDependencies),
  };
  return bed;
}
