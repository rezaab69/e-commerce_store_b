// In-memory adapters of the search module's ports, for the use-case tests: an engine of named
// indexes (store filter, collection filter, swap), the queue, and a catalog, stock and media
// library the test fills. The same flows against Meilisearch and PostgreSQL are in
// search.int.test.ts.
import { createUuidV7Generator, encodeTypeId, ID_PREFIXES, manualClock, type Uuid } from '@sb/core';

import type { IndexSettings } from '../domain/index-settings.ts';
import type { ProductDocument } from '../domain/product-document.ts';
import type { ProductSearchFilter } from '../domain/search-filter.ts';
import { ProductIndexing } from '../application/indexing.ts';
import type {
  CatalogSnapshot,
  FacetCounts,
  IndexQueue,
  InStore,
  ProductSearchQuery,
  ProductSearchResult,
  QueueEntry,
  QueueTargetKind,
  SearchEngine,
} from '../application/ports.ts';

export const TEST_STORE = '0193a9c4-1a2b-7c3d-8e4f-0000000000f1' as Uuid;

class InMemoryEngine implements SearchEngine {
  readonly indexes = new Map<string, Map<string, ProductDocument>>();
  readonly settings = new Map<string, IndexSettings>();
  /** Set to make the next write fail, as an unreachable engine would. */
  failNextWrite = false;

  #index(name: string): Map<string, ProductDocument> {
    const index = this.indexes.get(name) ?? new Map<string, ProductDocument>();
    this.indexes.set(name, index);
    return index;
  }

  /** An index that exists: reading one that does not is an error, as in the engine itself. */
  #existing(name: string): Map<string, ProductDocument> {
    const index = this.indexes.get(name);
    if (index === undefined) throw new Error(`Index ${name} not found`);
    return index;
  }

  #fail(): void {
    if (this.failNextWrite) {
      this.failNextWrite = false;
      throw new Error('The engine is unreachable');
    }
  }

  #matching(name: string, storeId: Uuid, filter: ProductSearchFilter): ProductDocument[] {
    const collection =
      filter.collectionId === undefined
        ? undefined
        : encodeTypeId(ID_PREFIXES.collection, filter.collectionId);
    return [...this.#existing(name).values()]
      .filter(
        (document) =>
          document.store_id === storeId &&
          (collection === undefined || document.collection_ids.includes(collection)) &&
          (filter.available === undefined || document.available === filter.available),
      )
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  ensureIndex(index: string, settings: IndexSettings): Promise<void> {
    this.#index(index);
    this.settings.set(index, settings);
    return Promise.resolve();
  }

  upsert(index: string, documents: readonly ProductDocument[]): Promise<void> {
    this.#fail();
    const stored = this.#index(index);
    for (const document of documents) stored.set(document.id, document);
    return Promise.resolve();
  }

  remove(index: string, ids: readonly string[]): Promise<void> {
    this.#fail();
    const stored = this.#index(index);
    for (const id of ids) stored.delete(id);
    return Promise.resolve();
  }

  documentIds(
    index: string,
    storeId: Uuid,
    filter: ProductSearchFilter,
    page: { readonly offset: number; readonly limit: number },
  ): Promise<readonly string[]> {
    return Promise.resolve(
      this.#matching(index, storeId, filter)
        .slice(page.offset, page.offset + page.limit)
        .map(({ id }) => id),
    );
  }

  facets(): Promise<readonly FacetCounts[]> {
    return Promise.reject(new Error('The worker counts no facets'));
  }

  count(index: string, storeId: Uuid): Promise<number> {
    return Promise.resolve(this.#matching(index, storeId, {}).length);
  }

  search(index: string, storeId: Uuid, query: ProductSearchQuery): Promise<ProductSearchResult> {
    const hits = this.#matching(index, storeId, query.filter).filter(({ title }) =>
      title.toLowerCase().includes(query.q.toLowerCase()),
    );
    return Promise.resolve({
      hits: hits.slice(query.offset, query.offset + query.limit),
      total: hits.length,
    });
  }

  async searchIds(
    index: string,
    storeId: Uuid,
    query: ProductSearchQuery,
  ): Promise<{ readonly ids: readonly string[]; readonly total: number }> {
    const { hits, total } = await this.search(index, storeId, query);
    return { ids: hits.map(({ id }) => id), total };
  }

  indexNames(prefix: string): Promise<readonly string[]> {
    return Promise.resolve([...this.indexes.keys()].filter((name) => name.startsWith(prefix)));
  }

  swap(a: string, b: string): Promise<void> {
    const [first, second] = [this.#index(a), this.#index(b)];
    this.indexes.set(a, second);
    this.indexes.set(b, first);
    return Promise.resolve();
  }

  drop(index: string): Promise<void> {
    this.indexes.delete(index);
    return Promise.resolve();
  }
}

interface StoredEntry extends QueueEntry {
  readonly storeId: Uuid;
  readonly at: Date;
}

class InMemoryQueue implements IndexQueue {
  entries: StoredEntry[] = [];
  storeId: Uuid = TEST_STORE;

  enqueue(kind: QueueTargetKind, targetId: Uuid, at: Date): Promise<void> {
    const existing = this.entries.find(
      (entry) =>
        entry.storeId === this.storeId && entry.kind === kind && entry.targetId === targetId,
    );
    this.entries = [
      ...this.entries.filter((entry) => entry !== existing),
      {
        storeId: this.storeId,
        kind,
        targetId,
        revision: (existing?.revision ?? 0) + 1,
        at: existing?.at ?? at,
      },
    ];
    return Promise.resolve();
  }

  oldest(limit: number): Promise<readonly QueueEntry[]> {
    return Promise.resolve(
      this.entries
        .filter(({ storeId }) => storeId === this.storeId)
        .sort((a, b) => a.at.getTime() - b.at.getTime())
        .slice(0, limit)
        .map(({ kind, targetId, revision }) => ({ kind, targetId, revision })),
    );
  }

  remove(entries: readonly QueueEntry[]): Promise<void> {
    this.entries = this.entries.filter(
      (stored) =>
        stored.storeId !== this.storeId ||
        !entries.some(
          (entry) =>
            entry.kind === stored.kind &&
            entry.targetId === stored.targetId &&
            entry.revision === stored.revision,
        ),
    );
    return Promise.resolve();
  }

  count(): Promise<number> {
    return Promise.resolve(this.entries.filter(({ storeId }) => storeId === this.storeId).length);
  }
}

export interface SearchTestbed {
  readonly indexing: ProductIndexing;
  readonly engine: InMemoryEngine;
  readonly queue: InMemoryQueue;
  /** The live products by identifier; deleting one makes it gone. */
  readonly products: Map<Uuid, CatalogSnapshot>;
  /** Which variants can be bought; absent ones cannot. */
  readonly forSale: Map<Uuid, boolean>;
  readonly images: Map<Uuid, { readonly alt: string | null; readonly url: string | null }>;
  /** Collections and their products. */
  readonly collections: Map<Uuid, Uuid[]>;
  readonly syncRequests: Uuid[];
  readonly target: { value: string | null };
  /** Units of work the use cases opened. */
  readonly units: { count: number };
  readonly inStore: InStore;
  addProduct(changes?: Partial<CatalogSnapshot>): CatalogSnapshot;
  newId(): Uuid;
}

export function searchTestbed(): SearchTestbed {
  const clock = manualClock(new Date('2026-12-09T10:00:00.000Z'));
  const generator = createUuidV7Generator({ clock });
  const newId = (): Uuid => {
    clock.advance(1);
    return generator.next();
  };
  const engine = new InMemoryEngine();
  const queue = new InMemoryQueue();
  const products = new Map<Uuid, CatalogSnapshot>();
  const forSale = new Map<Uuid, boolean>();
  const images = new Map<Uuid, { readonly alt: string | null; readonly url: string | null }>();
  const collections = new Map<Uuid, Uuid[]>();
  const syncRequests: Uuid[] = [];
  const target = { value: null as string | null };
  const units = { count: 0 };
  const inStore: InStore = (fn) => {
    units.count += 1;
    return fn();
  };
  const sorted = (ids: Iterable<Uuid>): Uuid[] => [...ids].sort();
  const indexing = new ProductIndexing({
    clock,
    engine,
    queue: () => queue,
    productIndex: 'test_products',
    catalog: {
      snapshots: (ids) =>
        Promise.resolve(
          sorted(ids).flatMap((id) => {
            const product = products.get(id);
            if (product === undefined) return [];
            const collectionIds = sorted(
              [...collections].filter(([, members]) => members.includes(id)).map(([c]) => c),
            );
            return [{ ...product, collectionIds }];
          }),
        ),
      idsAfter: (after, limit) =>
        Promise.resolve(
          sorted(products.keys())
            .filter((id) => after === null || id > after)
            .slice(0, limit),
        ),
      liveIds: (ids) => Promise.resolve(new Set(ids.filter((id) => products.has(id)))),
      idsInCollection: (id) => Promise.resolve(sorted(collections.get(id) ?? [])),
      productOfVariant: (variantId) =>
        Promise.resolve(
          [...products.values()].find(({ variants }) => variants.some(({ id }) => id === variantId))
            ?.id ?? null,
        ),
      count: () => Promise.resolve(products.size),
    },
    availability: {
      forSale: (ids) =>
        Promise.resolve(new Map(ids.map((id) => [id, forSale.get(id) ?? false] as const))),
    },
    images: {
      views: (ids) =>
        Promise.resolve(
          new Map(
            ids.flatMap((id) => {
              const image = images.get(id);
              return image === undefined
                ? []
                : [
                    [
                      id,
                      {
                        id,
                        alt: image.alt,
                        width: 100,
                        height: 100,
                        image: image.url === null ? null : { thumbnailUrl: image.url },
                      },
                    ] as const,
                  ];
            }),
          ),
        ),
    },
    target: {
      current: () => Promise.resolve(target.value),
      set: (index) => {
        target.value = index;
        return Promise.resolve();
      },
      clear: () => {
        target.value = null;
        return Promise.resolve();
      },
    },
    syncs: {
      request: (storeId) => {
        syncRequests.push(storeId);
        return Promise.resolve();
      },
    },
  });
  return {
    indexing,
    engine,
    queue,
    products,
    forSale,
    images,
    collections,
    syncRequests,
    target,
    units,
    inStore,
    newId,
    addProduct: (changes = {}) => {
      const id = newId();
      const product: CatalogSnapshot = {
        id,
        title: `Product ${id.slice(-4)}`,
        handle: `product-${id.slice(-4)}`,
        status: 'active',
        vendor: null,
        productType: null,
        tags: [],
        options: [],
        variants: [{ id: newId(), priceAmount: 1_000 }],
        mediaIds: [],
        collectionIds: [],
        createdAt: clock.now(),
        updatedAt: clock.now(),
        publishedAt: null,
        ...changes,
      };
      products.set(id, product);
      return product;
    },
  };
}
