// How a collection's products are read (P3.3.2): from the database without filters, through the
// search engine with them, and never with a transaction open while the engine is asked. Search and
// its suggestions (P3.7.1) come from the engine, and their products from the catalog again.
import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { ShownCollection, ShownProduct, ShownProductDetails } from '../../catalog/index.ts';
import type { ProductFacets } from '../../search/index.ts';
import type { StorefrontCatalogDependencies } from './ports.ts';
import { type CollectionPageRequest, StorefrontReads } from './storefront-reads.ts';

type MediaView =
  Awaited<ReturnType<StorefrontCatalogDependencies['media']['views']>> extends ReadonlyMap<
    Uuid,
    infer V
  >
    ? V
    : never;

const storeId = '0193c0a0-0000-7000-8000-00000000000a' as Uuid;
const collectionId = '0193c0a0-0000-7000-8000-0000000000c1' as Uuid;
const context: StoreContext = { storeId, actor: { kind: 'storefront', client: 'headless' } };
const id = (n: number) => `0193c0a0-0000-7000-8000-0000000001${String(n).padStart(2, '0')}` as Uuid;

const product = (n: number): ShownProduct => ({
  id: id(n),
  handle: `p-${String(n)}`,
  title: `P ${String(n)}`,
  vendor: null,
  createdAt: new Date(0),
  mediaId: null,
  secondMediaId: null,
  options: [],
  variants: [],
});

const FACETS: ProductFacets = {
  vendors: [],
  productTypes: [],
  tags: [],
  availability: { available: 1, unavailable: 0 },
  price: null,
  options: [{ name: 'Size', values: [{ value: 'L', count: 1 }] }],
};

/** What the reads need; `setup` runs a collection's page over them. */
function dependencies(options: {
  readonly sortOrder?: ShownCollection['sortOrder'];
  readonly shown?: readonly number[];
  readonly engine?: readonly number[] | 'down';
}) {
  const { sortOrder = 'title_asc', shown = [1, 2, 3], engine = [] } = options;
  let open = false;
  const asked: unknown[] = [];
  const failures: unknown[] = [];
  const never = () => Promise.reject(new Error('not used'));
  const inUnit = <T>(value: T): Promise<T> => {
    expect(open, 'the database is read in a unit of work').toBe(true);
    return Promise.resolve(value);
  };
  const ask = <T>(value: T): Promise<T> => {
    expect(open, 'the engine is asked outside every unit of work').toBe(false);
    return engine === 'down' ? Promise.reject(new Error('engine down')) : Promise.resolve(value);
  };
  const deps: StorefrontCatalogDependencies = {
    inStore: async (_context, fn) => {
      open = true;
      try {
        return await fn();
      } finally {
        open = false;
      }
    },
    catalog: {
      shownCounts: () => inUnit({ products: shown.length, collections: 1 }),
      sitemapEntries: (resource, { offset, limit }) =>
        inUnit(
          (resource === 'products' ? shown.map((n) => `product-${String(n)}`) : ['lamps'])
            .slice(offset, offset + limit)
            .map((handle) => ({ handle, updatedAt: new Date(0) })),
        ),
      products: never,
      related: never,
      product: never,
      collections: never,
      collectionsByIds: never,
      collectionsMatching: (words, limit) => {
        asked.push({ words, limit });
        return inUnit(
          [
            { id: collectionId, handle: 'lamps', title: 'Lamps' },
            { id: id(90), handle: 'lamp-shades', title: 'Lamp shades' },
          ]
            .slice(0, limit)
            .map((collection) => ({
              ...collection,
              descriptionHtml: '',
              mediaId: null,
              seoTitle: null,
              seoDescription: null,
              templateSuffix: null,
              sortOrder: 'manual' as const,
              createdAt: new Date(0),
              updatedAt: new Date(0),
            })),
        );
      },
      // As the catalog: those shown, in the order asked for.
      productsByIds: (ids) =>
        inUnit(ids.flatMap((wanted) => shown.map(product).filter((p) => p.id === wanted))),
      collection: (reference) =>
        inUnit(
          'handle' in reference && reference.handle === 'lamps'
            ? {
                id: collectionId,
                handle: 'lamps',
                title: 'Lamps',
                descriptionHtml: '',
                mediaId: null,
                seoTitle: null,
                seoDescription: null,
                templateSuffix: null,
                sortOrder,
                createdAt: new Date(0),
                updatedAt: new Date(0),
              }
            : null,
        ),
      collectionProducts: (query) => {
        asked.push(query);
        return inUnit(
          shown.slice(0, query.limit).map((n) => ({ id: id(n), sortValue: `P ${String(n)}` })),
        );
      },
      // The merchant's order here is the reverse of the engine's.
      inMerchantOrder: (_id, ids, { offset, limit }) =>
        inUnit([...ids].reverse().slice(offset, offset + limit)),
    },
    availability: { forSale: () => inUnit(new Map()) },
    media: { views: () => inUnit(new Map()) },
    metafields: { shown: () => inUnit(new Map()) },
    reviews: { published: never, ratingsOf: () => inUnit(new Map()) },
    filtering: {
      matching: (store, filter, page) => {
        asked.push({ store, filter, page });
        return ask(engine === 'down' ? [] : engine.map(id).slice(0, page.limit));
      },
      facets: (...args) => {
        asked.push({ facets: args });
        return ask(FACETS);
      },
      search: (ofStore, q, filter, page) => {
        asked.push({ ofStore, q, filter, page });
        const found = engine === 'down' ? [] : engine.map(id);
        return ask({
          ids: found.slice(page.offset, page.offset + page.limit),
          total: found.length,
        });
      },
      suggest: (ofStore, q, limit) => {
        asked.push({ ofStore, q, limit });
        return ask(engine === 'down' ? [] : engine.map(id).slice(0, limit));
      },
    },
    onEngineFailure: (error) => failures.push(error),
  };
  return { deps, asked, failures };
}

function setup(options: Parameters<typeof dependencies>[0]) {
  const { deps, asked, failures } = dependencies(options);
  const read = (request: Partial<CollectionPageRequest>, handle = 'lamps') =>
    new StorefrontReads(deps).collectionProducts(
      context,
      { handle },
      { order: null, filter: null, facets: false, position: null, limit: 2, ...request },
    );
  return { read, asked, failures };
}

const handles = (page: { products: readonly { product: ShownProduct }[] }) =>
  page.products.map(({ product: { handle } }) => handle);

describe('a collection without filters', () => {
  it('comes from the database in its own order, and needs no engine', async () => {
    const { read, asked } = setup({ engine: 'down' });

    const page = await read({});

    if (!page.ok) throw new Error(page.error.message);
    expect(handles(page.value)).toEqual(['p-1', 'p-2']);
    expect(page.value.next).toEqual({
      kind: 'after',
      sortOrder: 'title_asc',
      value: 'P 2',
      id: id(2),
    });
    expect(page.value.facets).toBeNull();
    expect(asked).toEqual([{ collectionId, sortOrder: 'title_asc', after: null, limit: 3 }]);
  });

  it('takes the order a shopper chose, and where the page before ended', async () => {
    const { read, asked } = setup({});

    await read({
      order: { by: 'createdAt', direction: 'desc' },
      position: {
        kind: 'after',
        sortOrder: 'created_desc',
        value: '2026-12-14T12:00:00.000Z',
        id: id(1),
      },
    });
    await read({ order: { by: 'price', direction: 'asc' } });

    expect(asked).toMatchObject([
      { sortOrder: 'created_desc', after: { value: '2026-12-14T12:00:00.000Z', id: id(1) } },
      { sortOrder: 'price_asc', after: null },
    ]);
  });

  it('refuses to go on after the merchant changed its order', async () => {
    const { read, asked } = setup({ sortOrder: 'price_asc' });

    const page = await read({
      position: { kind: 'after', sortOrder: 'title_asc', value: 'P 2', id: id(2) },
    });

    expect(page).toMatchObject({ error: { code: 'validation_error' } });
    expect(asked).toEqual([]);
  });

  it('has facets when asked, and goes without them while the engine is down', async () => {
    const counted = setup({});
    const up = await counted.read({ facets: true });
    expect(counted.asked).toContainEqual({ facets: [{ storeId, collectionId }, {}] });
    const { read, failures } = setup({ engine: 'down' });
    const down = await read({ facets: true });

    expect(up).toMatchObject({ ok: true, value: { facets: FACETS } });
    expect(down).toMatchObject({ ok: true, value: { facets: null } });
    expect(failures).toHaveLength(1);
  });

  it('is not found when shoppers cannot see it', async () => {
    const { read } = setup({});

    expect(await read({}, 'hidden')).toMatchObject({ error: { code: 'not_found' } });
    expect(await read({ filter: { available: true } }, 'hidden')).toMatchObject({
      error: { code: 'not_found' },
    });
  });
});

describe('a filtered collection', () => {
  const filter = { vendor: ['Acme'] };

  it('is sorted by the engine, and paged by offset', async () => {
    const { read, asked } = setup({ sortOrder: 'price_desc', engine: [3, 1, 2] });

    const page = await read({ filter, position: { kind: 'offset', offset: 4 } });

    if (!page.ok) throw new Error(page.error.message);
    expect(page.value.next).toEqual({ kind: 'offset', offset: 6 });
    expect(asked).toEqual([
      {
        store: { storeId, collectionId },
        filter,
        page: { order: { by: 'price', direction: 'desc' }, offset: 4, limit: 3 },
      },
    ]);
  });

  it.each([
    ['title_asc', 'title', 'asc'],
    ['title_desc', 'title', 'desc'],
    ['price_asc', 'price', 'asc'],
    ['created_asc', 'createdAt', 'asc'],
    ['created_desc', 'createdAt', 'desc'],
  ] as const)('keeps the collection’s own order, %s', async (sortOrder, by, direction) => {
    const { read, asked } = setup({ sortOrder });

    await read({ filter });

    expect(asked).toMatchObject([{ page: { order: { by, direction } } }]);
  });

  it('leaves out what the catalog no longer shows, though the index still has it', async () => {
    const { read } = setup({ shown: [1], engine: [1, 2] });

    const page = await read({ filter });

    if (!page.ok) throw new Error(page.error.message);
    expect(handles(page.value)).toEqual(['p-1']);
  });

  it('takes the merchant’s order from the database, which alone knows it', async () => {
    const { read, asked } = setup({ sortOrder: 'manual', engine: [1, 2, 3] });

    const page = await read({ filter });

    if (!page.ok) throw new Error(page.error.message);
    expect(page.value.products.map(({ product: p }) => p.id).sort()).toEqual([id(2), id(3)]);
    expect(page.value.next).toEqual({ kind: 'offset', offset: 2 });
    expect(asked).toMatchObject([{ page: { order: null, offset: 0, limit: 5_000 } }]);
  });

  it('is unavailable while the engine is down', async () => {
    const { read, failures } = setup({ engine: 'down' });

    expect(await read({ filter })).toMatchObject({ error: { code: 'provider_unavailable' } });
    expect(failures).toHaveLength(1);
  });
});

describe('products and collections', () => {
  const viewOf = (of: Uuid) => ({ id: of }) as unknown as MediaView;
  const image = (n: number) => viewOf(id(n));

  /** Products 1 and 2 are on sale; 1 has the images 8 and 9, of which 9 was deleted. */
  function catalogOf() {
    const { deps } = dependencies({});
    const details: ShownProductDetails = {
      ...product(1),
      mediaId: id(8),
      secondMediaId: id(9),
      descriptionHtml: '',
      productType: 'Lamp',
      tags: [],
      seoTitle: null,
      seoDescription: null,
      templateSuffix: null,
      publishedAt: null,
      updatedAt: new Date(0),
      options: [],
      mediaIds: [id(8), id(9)],
    };
    const lamps: ShownCollection = {
      id: collectionId,
      handle: 'lamps',
      title: 'Lamps',
      descriptionHtml: '',
      mediaId: id(8),
      seoTitle: null,
      seoDescription: null,
      templateSuffix: null,
      sortOrder: 'manual',
      createdAt: new Date(0),
      updatedAt: new Date(0),
    };
    const bare = { ...lamps, id: id(50), handle: 'bare', mediaId: null };
    return new StorefrontReads({
      ...deps,
      catalog: {
        ...deps.catalog,
        products: ({ limit }) => Promise.resolve([details, product(2)].slice(0, limit)),
        product: (reference) =>
          Promise.resolve('handle' in reference && reference.handle === 'p-1' ? details : null),
        related: (of, limit) =>
          Promise.resolve(of.productType === 'Lamp' ? [product(2)].slice(0, limit) : []),
        collections: () => Promise.resolve([lamps, bare]),
        collectionsByIds: (ids) =>
          Promise.resolve([lamps, bare].filter((collection) => ids.includes(collection.id))),
      },
      media: {
        views: (ids) => Promise.resolve(new Map(ids.includes(id(8)) ? [[id(8), image(8)]] : [])),
      },
    });
  }

  it('have their first image, and all that still exist on their page', async () => {
    const reads = catalogOf();
    const page = { sort: { field: 'title', direction: 'asc' }, after: null, limit: 2 } as const;

    const cards = await reads.products(context, page);
    const found = await reads.product(context, { handle: 'p-1' });

    expect(cards.map((card) => [card.product.handle, card.image?.id ?? null])).toEqual([
      ['p-1', id(8)],
      ['p-2', null],
    ]);
    expect(found?.images.map((view) => view.id)).toEqual([id(8)]);
    expect(await reads.product(context, { handle: 'p-9' })).toBeNull();
    const named = await reads.productsByIds(context, [id(2), id(3)]);
    expect(named.map((card) => card.product.handle)).toEqual(['p-2', 'p-3']);
  });

  it('have their second image in a list, when it still exists', async () => {
    const reads = catalogOf();
    const page = { sort: { field: 'title', direction: 'asc' }, after: null, limit: 2 } as const;
    // Image 9 was deleted.
    const [card] = await reads.products(context, page);
    expect(card).toMatchObject({ image: { id: id(8) }, secondImage: null });

    const { deps } = dependencies({});
    const both = new StorefrontReads({
      ...deps,
      catalog: {
        ...deps.catalog,
        products: () =>
          Promise.resolve([{ ...product(1), mediaId: id(8), secondMediaId: id(9) }, product(2)]),
      },
      media: { views: (ids) => Promise.resolve(new Map(ids.map((of) => [of, viewOf(of)]))) },
    });
    const shown = await both.products(context, page);
    expect(shown.map(({ secondImage }) => secondImage?.id ?? null)).toEqual([id(9), null]);
  });

  it('have recommendations, which a missing product does not', async () => {
    const reads = catalogOf();

    const related = await reads.recommendations(context, { handle: 'p-1' }, 4);

    expect(related?.of).toBe(id(1));
    expect(related?.products.map((card) => card.product.handle)).toEqual(['p-2']);
    expect(await reads.recommendations(context, { handle: 'p-9' }, 4)).toBeNull();
  });

  it('list collections with their image, if they have one', async () => {
    const reads = catalogOf();
    const page = { sort: { field: 'title', direction: 'asc' }, after: null, limit: 2 } as const;

    const all = await reads.collections(context, page);
    const named = await reads.collectionsByIds(context, [id(50)]);

    expect(all.map((card) => card.image?.id ?? null)).toEqual([id(8), null]);
    expect(named.map((card) => card.collection.handle)).toEqual(['bare']);
    expect((await reads.collection(context, { handle: 'lamps' }))?.collection.id).toBe(
      collectionId,
    );
    expect(await reads.collection(context, { handle: 'hidden' })).toBeNull();
  });
});

describe('search', () => {
  function searching(options: Parameters<typeof dependencies>[0]) {
    const { deps, asked, failures } = dependencies(options);
    const reads = new StorefrontReads(deps);
    const search = (request: Partial<Parameters<StorefrontReads['search']>[1]>) =>
      reads.search(context, {
        q: 'lamp',
        order: null,
        filter: null,
        facets: false,
        offset: 0,
        limit: 2,
        ...request,
      });
    return { reads, search, asked, failures };
  }

  it('finds products in the engine’s order, and reads them from the catalog', async () => {
    const { search, asked } = searching({ shown: [1, 2, 3], engine: [3, 1, 2] });

    const page = await search({ filter: { tags: ['sale'] } });

    if (!page.ok) throw new Error(page.error.message);
    expect(handles(page.value)).toEqual(['p-3', 'p-1']);
    expect(page.value).toMatchObject({ total: 3, next: 2, facets: null });
    expect(asked).toEqual([
      {
        ofStore: storeId,
        q: 'lamp',
        filter: { tags: ['sale'] },
        page: { order: null, offset: 0, limit: 3 },
      },
    ]);
  });

  it('counts the facets of the results, with the words', async () => {
    const { search, asked } = searching({ engine: [1] });

    const page = await search({ facets: true, order: { by: 'price', direction: 'asc' } });

    expect(page).toMatchObject({ ok: true, value: { facets: FACETS, next: null } });
    expect(asked).toContainEqual({ facets: [{ storeId }, {}, 'lamp'] });
  });

  it('leaves out what the catalog no longer shows', async () => {
    const { search } = searching({ shown: [2], engine: [1, 2, 3] });

    const page = await search({});

    if (!page.ok) throw new Error(page.error.message);
    expect(handles(page.value)).toEqual(['p-2']);
  });

  it('has no page past the 1,000th result, where the engine stops', async () => {
    const { search } = searching({ engine: Array.from({ length: 1_001 }, (_, n) => n + 1) });

    expect(await search({ offset: 996 })).toMatchObject({ ok: true, value: { next: 998 } });
    expect(await search({ offset: 998 })).toMatchObject({ ok: true, value: { next: null } });
  });

  it('is unavailable while the engine is down', async () => {
    const { search, failures } = searching({ engine: 'down' });

    expect(await search({})).toMatchObject({ error: { code: 'provider_unavailable' } });
    expect(failures).toHaveLength(1);
  });

  it('suggests products by relevance, and collections by their title’s words', async () => {
    const { reads, asked } = searching({ shown: [1, 2], engine: [2, 9, 1] });

    const suggested = await reads.suggest(context, '  Desk   lam ', 2);

    if (!suggested.ok) throw new Error(suggested.error.message);
    expect(suggested.value.products.map(({ product: p }) => p.handle)).toEqual(['p-2']);
    expect(suggested.value.collections.map(({ handle }) => handle)).toEqual([
      'lamps',
      'lamp-shades',
    ]);
    expect(asked).toEqual([
      { ofStore: storeId, q: 'Desk   lam', limit: 2 },
      { words: ['Desk', 'lam'], limit: 2 },
    ]);
  });

  it('suggests nothing while the engine is down', async () => {
    const { reads, failures } = searching({ engine: 'down' });

    expect(await reads.suggest(context, 'lamp', 4)).toMatchObject({
      error: { code: 'provider_unavailable' },
    });
    expect(failures).toHaveLength(1);
  });
});

describe('sitemaps (P3.8.3)', () => {
  it('count and page what shoppers can see, in a unit of work', async () => {
    const reads = new StorefrontReads(dependencies({ shown: [1, 2, 3] }).deps);
    await expect(reads.shownCounts(context)).resolves.toEqual({ products: 3, collections: 1 });
    await expect(
      reads.sitemapEntries(context, 'products', { offset: 1, limit: 5 }),
    ).resolves.toEqual([
      { handle: 'product-2', updatedAt: new Date(0) },
      { handle: 'product-3', updatedAt: new Date(0) },
    ]);
    await expect(
      reads.sitemapEntries(context, 'collections', { offset: 0, limit: 5 }),
    ).resolves.toEqual([{ handle: 'lamps', updatedAt: new Date(0) }]);
  });
});
