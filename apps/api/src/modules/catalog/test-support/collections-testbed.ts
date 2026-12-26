// In-memory adapters of the collection ports, over the catalog testbed's products, for the use-case
// unit tests. Locks, constraints, the outbox and row-level security are proven by the integration
// tests against PostgreSQL.
import { createUuidV7Generator, type Uuid } from '@sb/core';

import { DomPurifyRichTextSanitizer } from '../../../runtime/security/rich-text.ts';
import type {
  CollectionEventKind,
  CollectionListQuery,
  CollectionProductRecord,
  CollectionProductsQuery,
  CollectionRecord,
  CollectionRef,
  CollectionRepository,
  CollectionSaveOutcome,
  CollectionState,
  MatchingCollection,
  ProductSubject,
} from '../application/collection-ports.ts';
import { CollectionMembership } from '../application/collection-membership.ts';
import { type CollectionUseCases, createCollectionUseCases } from '../application/collections.ts';
import type { ProductRecord } from '../application/ports.ts';
import { type CatalogTestbed, catalogTestbed } from './testbed.ts';

interface StoredCollection extends CollectionState {
  readonly id: Uuid;
  readonly version: number;
  readonly membershipRevision: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

interface Membership {
  readonly collectionId: Uuid;
  readonly productId: Uuid;
  readonly source: 'manual' | 'rule';
  readonly position: number | null;
}

type ProductRows = ReadonlyMap<Uuid, ProductRecord & { readonly deletedAt: Date | null }>;

function compare(a: number | string, b: number | string): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b));
}

class InMemoryCollectionRepository implements CollectionRepository {
  readonly rows = new Map<Uuid, StoredCollection>();
  memberships: Membership[] = [];
  readonly #products: ProductRows;

  constructor(products: ProductRows) {
    this.#products = products;
  }

  #live(productId: Uuid): (ProductRecord & { readonly deletedAt: Date | null }) | null {
    const product = this.#products.get(productId);
    return product?.deletedAt === null ? product : null;
  }

  #record(row: StoredCollection): CollectionRecord {
    return {
      ...row,
      productsCount: this.memberships.filter(
        ({ collectionId, productId }) => collectionId === row.id && this.#live(productId) !== null,
      ).length,
    };
  }

  #matching(row: StoredCollection): MatchingCollection {
    return {
      id: row.id,
      handle: row.handle,
      kind: row.kind,
      rules: row.rules,
      rulesMatch: row.rulesMatch,
      rulesRevision: row.rulesRevision,
      membershipRevision: row.membershipRevision,
    };
  }

  find(id: Uuid): Promise<CollectionRecord | null> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? null : this.#record(row));
  }

  list(query: CollectionListQuery): Promise<readonly CollectionRecord[]> {
    const { field, direction } = query.sort;
    const valueOf = (row: StoredCollection): string =>
      field === 'title' ? row.title : row[field].toISOString();
    const sign = direction === 'asc' ? 1 : -1;
    const search = query.search?.toLowerCase() ?? null;
    const rows = [...this.rows.values()]
      .filter(
        (row) =>
          (search === null || row.title.toLowerCase().includes(search)) &&
          (query.kind === null || row.kind === query.kind) &&
          (query.ids === undefined || query.ids.includes(row.id)),
      )
      .sort((a, b) => sign * (valueOf(a).localeCompare(valueOf(b)) || a.id.localeCompare(b.id)));
    const { after } = query;
    const start =
      after === null
        ? 0
        : rows.findIndex((row) => {
            const value = after.value instanceof Date ? after.value.toISOString() : after.value;
            return sign * (valueOf(row).localeCompare(value) || row.id.localeCompare(after.id)) > 0;
          });
    return Promise.resolve(
      (start === -1 ? [] : rows.slice(start, start + query.limit)).map((row) => this.#record(row)),
    );
  }

  handleTaken(handle: string, except: Uuid | null): Promise<boolean> {
    return Promise.resolve(
      [...this.rows.values()].some(
        (row) => row.id !== except && row.handle.toLowerCase() === handle.toLowerCase(),
      ),
    );
  }

  handlesLike(base: string): Promise<readonly string[]> {
    const prefix = `${base.toLowerCase()}-`;
    return Promise.resolve(
      [...this.rows.values()]
        .map(({ handle }) => handle)
        .filter(
          (handle) =>
            handle.toLowerCase() === base.toLowerCase() ||
            (handle.toLowerCase().startsWith(prefix) && /^\d+$/u.test(handle.slice(prefix.length))),
        ),
    );
  }

  async insert(id: Uuid, state: CollectionState, now: Date): Promise<'saved' | 'handle_taken'> {
    if (await this.handleTaken(state.handle, null)) return 'handle_taken';
    this.rows.set(id, {
      ...state,
      id,
      version: 1,
      membershipRevision: 0,
      createdAt: now,
      updatedAt: now,
    });
    return 'saved';
  }

  async save(
    id: Uuid,
    expectedVersion: number,
    state: CollectionState,
    now: Date,
  ): Promise<CollectionSaveOutcome> {
    const row = this.rows.get(id);
    if (row?.version !== expectedVersion) return 'version_conflict';
    if (await this.handleTaken(state.handle, id)) return 'handle_taken';
    this.rows.set(id, { ...row, ...state, version: row.version + 1, updatedAt: now });
    return 'saved';
  }

  delete(id: Uuid, expectedVersion: number): Promise<boolean> {
    if (this.rows.get(id)?.version !== expectedVersion) return Promise.resolve(false);
    this.rows.delete(id);
    this.memberships = this.memberships.filter(({ collectionId }) => collectionId !== id);
    return Promise.resolve(true);
  }

  setProducts(
    id: Uuid,
    expectedVersion: number,
    productIds: readonly Uuid[],
    now: Date,
  ): Promise<boolean> {
    const row = this.rows.get(id);
    if (row?.version !== expectedVersion) return Promise.resolve(false);
    this.memberships = [
      ...this.memberships.filter(({ collectionId }) => collectionId !== id),
      ...productIds.map((productId, index) => ({
        collectionId: id,
        productId,
        source: 'manual' as const,
        position: index + 1,
      })),
    ];
    this.rows.set(id, { ...row, version: row.version + 1, updatedAt: now });
    return Promise.resolve(true);
  }

  liveProducts(ids: readonly Uuid[]): Promise<ReadonlySet<Uuid>> {
    return Promise.resolve(new Set(ids.filter((id) => this.#live(id) !== null)));
  }

  products(query: CollectionProductsQuery): Promise<readonly CollectionProductRecord[]> {
    const [field, direction] = ((): ['position' | 'title' | 'created' | 'price', 1 | -1] => {
      switch (query.sortOrder) {
        case 'manual':
          return ['position', 1];
        case 'title_asc':
          return ['title', 1];
        case 'title_desc':
          return ['title', -1];
        case 'created_asc':
          return ['created', 1];
        case 'created_desc':
          return ['created', -1];
        case 'price_asc':
          return ['price', 1];
        case 'price_desc':
          return ['price', -1];
      }
    })();
    const records = this.memberships
      .filter(({ collectionId }) => collectionId === query.collectionId)
      .flatMap(({ productId, position }): CollectionProductRecord[] => {
        const product = this.#live(productId);
        if (product === null) return [];
        if (query.activeOnly === true && product.status !== 'active') return [];
        const sortValue =
          field === 'position'
            ? (position ?? 0)
            : field === 'title'
              ? product.title
              : field === 'created'
                ? product.createdAt.toISOString()
                : Math.min(...product.variants.map(({ priceAmount }) => priceAmount));
        return [
          {
            id: product.id,
            title: product.title,
            handle: product.handle,
            status: product.status,
            position,
            sortValue,
          },
        ];
      })
      .sort((a, b) => direction * (compare(a.sortValue, b.sortValue) || a.id.localeCompare(b.id)));
    const { after } = query;
    const start =
      after === null
        ? 0
        : records.findIndex(
            (row) =>
              direction * (compare(row.sortValue, after.value) || row.id.localeCompare(after.id)) >
              0,
          );
    return Promise.resolve(start === -1 ? [] : records.slice(start, start + query.limit));
  }

  imageUses(mediaId: Uuid): Promise<number> {
    return Promise.resolve(
      [...this.rows.values()].filter(({ imageMediaId }) => imageMediaId === mediaId).length,
    );
  }

  releaseImage(mediaId: Uuid, now: Date): Promise<readonly CollectionRef[]> {
    const released: CollectionRef[] = [];
    for (const row of this.rows.values()) {
      if (row.imageMediaId !== mediaId) continue;
      this.rows.set(row.id, {
        ...row,
        imageMediaId: null,
        version: row.version + 1,
        updatedAt: now,
      });
      released.push({ id: row.id, handle: row.handle, kind: row.kind });
    }
    return Promise.resolve(released);
  }

  matchingCollections(): Promise<readonly MatchingCollection[]> {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(({ kind }) => kind === 'automated')
        .map((row) => this.#matching(row)),
    );
  }

  lockForRebuild(id: Uuid): Promise<MatchingCollection | null> {
    const row = this.rows.get(id);
    return Promise.resolve(row?.kind === 'automated' ? this.#matching(row) : null);
  }

  #subject(product: ProductRecord): ProductSubject {
    return {
      id: product.id,
      title: product.title,
      vendor: product.vendor,
      productType: product.productType,
      tags: product.tags,
      variants: product.variants.map((variant) => ({
        id: variant.id,
        priceAmount: variant.priceAmount,
        tracked: variant.inventoryTracked,
      })),
    };
  }

  lockSubject(productId: Uuid): Promise<ProductSubject | null> {
    const product = this.#live(productId);
    return Promise.resolve(product === null ? null : this.#subject(product));
  }

  subjects(after: Uuid | null, limit: number): Promise<readonly ProductSubject[]> {
    return Promise.resolve(
      [...this.#products.values()]
        .filter(({ id, deletedAt }) => deletedAt === null && (after === null || id > after))
        .sort((a, b) => a.id.localeCompare(b.id))
        .slice(0, limit)
        .map((product) => this.#subject(product)),
    );
  }

  productOfVariant(variantId: Uuid): Promise<Uuid | null> {
    for (const product of this.#products.values()) {
      if (product.variants.some(({ id }) => id === variantId)) return Promise.resolve(product.id);
    }
    return Promise.resolve(null);
  }

  matchedCollectionsOf(productId: Uuid): Promise<ReadonlySet<Uuid>> {
    return Promise.resolve(
      new Set(
        this.memberships
          .filter((row) => row.productId === productId && row.source === 'rule')
          .map(({ collectionId }) => collectionId),
      ),
    );
  }

  matchedProducts(collectionId: Uuid): Promise<ReadonlySet<Uuid>> {
    return Promise.resolve(
      new Set(
        this.memberships
          .filter((row) => row.collectionId === collectionId && row.source === 'rule')
          .map(({ productId }) => productId),
      ),
    );
  }

  addMatches(collectionId: Uuid, productIds: readonly Uuid[]): Promise<void> {
    for (const productId of productIds) {
      this.memberships.push({ collectionId, productId, source: 'rule', position: null });
    }
    return Promise.resolve();
  }

  removeMatches(collectionId: Uuid, productIds: readonly Uuid[]): Promise<void> {
    this.memberships = this.memberships.filter(
      (row) => row.collectionId !== collectionId || !productIds.includes(row.productId),
    );
    return Promise.resolve();
  }

  removeProduct(productId: Uuid): Promise<readonly CollectionRef[]> {
    const left = new Set(
      this.memberships
        .filter((row) => row.productId === productId)
        .map(({ collectionId }) => collectionId),
    );
    this.memberships = this.memberships.filter((row) => row.productId !== productId);
    return Promise.resolve(
      [...left].flatMap((id) => {
        const row = this.rows.get(id);
        return row === undefined ? [] : [row];
      }),
    );
  }

  markMatched(collectionId: Uuid, revision: number): Promise<void> {
    const row = this.rows.get(collectionId);
    if (row !== undefined) this.rows.set(collectionId, { ...row, membershipRevision: revision });
    return Promise.resolve();
  }

  markAllStale(): Promise<readonly CollectionRef[]> {
    const marked: CollectionRef[] = [];
    for (const row of this.rows.values()) {
      if (row.kind !== 'automated') continue;
      this.rows.set(row.id, { ...row, membershipRevision: 0 });
      marked.push({ id: row.id, handle: row.handle, kind: row.kind });
    }
    return Promise.resolve(marked);
  }
}

interface RecordedCollectionEvent {
  readonly kind: CollectionEventKind;
  readonly collectionId: Uuid;
  readonly handle: string;
}

export interface CollectionsTestbed {
  readonly catalog: CatalogTestbed;
  readonly useCases: CollectionUseCases;
  readonly membership: CollectionMembership;
  readonly collections: InMemoryCollectionRepository;
  /** Available per tracked variant; a tracked variant not here has none. */
  readonly stock: Map<Uuid, number>;
  readonly events: RecordedCollectionEvent[];
  /** The addresses that changed, as the content module hears of them. */
  readonly moves: { readonly from: string; readonly to: string }[];
}

export function collectionsTestbed(): CollectionsTestbed {
  const catalog = catalogTestbed();
  const collections = new InMemoryCollectionRepository(catalog.products.rows);
  catalog.products.membersOf = (collectionId) =>
    new Set(
      collections.memberships
        .filter((row) => row.collectionId === collectionId)
        .map(({ productId }) => productId),
    );
  const stock = new Map<Uuid, number>();
  const events: RecordedCollectionEvent[] = [];
  const pick = (wanted: readonly Uuid[]) =>
    new Map(
      wanted.flatMap((id) => {
        const image = catalog.images.get(id);
        return image === undefined ? [] : [[id, image] as const];
      }),
    );
  const moves: { readonly from: string; readonly to: string }[] = [];
  const deps = {
    moved: (moved: readonly { readonly from: string; readonly to: string }[]) => {
      moves.push(...moved);
      return Promise.resolve();
    },
    clock: catalog.clock,
    ids: createUuidV7Generator(),
    collections: () => collections,
    media: {
      usableImages: (wanted: readonly Uuid[]) => Promise.resolve(pick(wanted)),
      images: (wanted: readonly Uuid[]) => Promise.resolve(pick(wanted)),
    },
    richText: new DomPurifyRichTextSanitizer(),
    events: {
      record: (kind: CollectionEventKind, collection: CollectionRef) => {
        events.push({ kind, collectionId: collection.id, handle: collection.handle });
        return Promise.resolve();
      },
    },
    stock: {
      availableOf: (variantIds: readonly Uuid[]) =>
        Promise.resolve(new Map(variantIds.map((id) => [id, stock.get(id) ?? 0] as const))),
    },
  };
  return {
    catalog,
    useCases: createCollectionUseCases(deps),
    membership: new CollectionMembership(deps),
    collections,
    stock,
    events,
    moves,
  };
}
