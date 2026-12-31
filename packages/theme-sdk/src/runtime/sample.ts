// Sample data for the theme playground and themes' tests (storefront §14 Testing, §16): a small
// store that exercises what sections show — a product with a 3 × 4 variant matrix where one
// combination does not exist and some are sold out, a product on sale, one sold out, collections
// with and without images, a nested menu and a page. Images are SVG data addresses with no text,
// so pages render without the network and look the same on every machine.
import { POLICY_TYPES, type PolicyType } from '@sb/contracts';
import { type Money, money } from '@sb/core';

import type { ListingOptions, ListingPage, Reference, StorefrontClient } from '../data/client.ts';
import type { ProductListing } from '../data/listing.ts';
import type { RouteContext } from '../definitions.ts';
import type { SettingsManifest, ThemeManifest } from '../document/manifest.ts';
import { linkKey, type References } from '../document/resolve.ts';
import { type TemplateDocument, type TemplateKey, templateTypeOf } from '../document/template.ts';
import type { StoreInfo } from '../primitives/context.ts';
import type { SettingDescriptor } from '../settings.ts';
import type {
  RichTextHtml,
  StorefrontCollection,
  StorefrontFacets,
  StorefrontArticle,
  StorefrontBlog,
  StorefrontImage,
  StorefrontMenu,
  StorefrontPage,
  StorefrontPolicy,
  StorefrontProduct,
  StorefrontProductSummary,
  StorefrontReview,
  StorefrontVariant,
} from '../data/types.ts';

const UPDATED_AT = '2026-12-01T12:00:00.000Z';
const SEO = { title: null, description: null } as const;

const html = (value: string) => value as RichTextHtml;
const usd = (amount: number): Money => money(amount, 'USD');

/** An image of `svg`, whose content fills `width` by `height`: no network, and no text in it. */
export function sampleImage(
  id: string,
  {
    width,
    height,
    base,
    content,
  }: { width: number; height: number; base: string; content: string },
  alt: string,
): StorefrontImage {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(width)} ${String(height)}">` +
    `${content}</svg>`;
  const url = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  return {
    id,
    url,
    width,
    height,
    alt,
    focalPoint: null,
    sizes: [{ width, url }],
    placeholder: base,
  };
}

/** A placeholder picture: shapes in two tones, no text (storefront §14 Localization). */
function picture(
  id: string,
  { width, height, base, shape }: { width: number; height: number; base: string; shape: string },
  alt: string,
): StorefrontImage {
  const radius = Math.round(Math.min(width, height) / 4);
  const content =
    `<rect width="${String(width)}" height="${String(height)}" fill="${base}"/>` +
    `<circle cx="${String(width / 2)}" cy="${String(height / 2)}" r="${String(radius)}" fill="${shape}"/>`;
  return sampleImage(id, { width, height, base, content }, alt);
}

const ids = {
  lantern: 'prod_01jcz7m3k8e4rt5v6w7x8y9za1',
  lamp: 'prod_01jcz7m3k8e4rt5v6w7x8y9za2',
  mug: 'prod_01jcz7m3k8e4rt5v6w7x8y9za3',
  throw: 'prod_01jcz7m3k8e4rt5v6w7x8y9za4',
  lighting: 'col_01jcz7m3k8e4rt5v6w7x8y9za1',
  kitchen: 'col_01jcz7m3k8e4rt5v6w7x8y9za2',
  living: 'col_01jcz7m3k8e4rt5v6w7x8y9za3',
  menu: 'menu_01jcz7m3k8e4rt5v6w7x8y9za1',
  footerMenu: 'menu_01jcz7m3k8e4rt5v6w7x8y9za2',
  page: 'page_01jcz7m3k8e4rt5v6w7x8y9za1',
  blog: 'blog_01jcz7m3k8e4rt5v6w7x8y9za1',
  article: 'art_01jcz7m3k8e4rt5v6w7x8y9za1',
} as const;

const square = (base: string, shape: string) => ({ width: 800, height: 800, base, shape });

const images = {
  red: picture('med_01jcz7m3k8e4rt5v6w7x8y9za1', square('#fde2e2', '#b91c1c'), 'Red paper lantern'),
  green: picture(
    'med_01jcz7m3k8e4rt5v6w7x8y9za2',
    square('#dcfce7', '#15803d'),
    'Green paper lantern',
  ),
  blue: picture(
    'med_01jcz7m3k8e4rt5v6w7x8y9za3',
    square('#dbeafe', '#1d4ed8'),
    'Blue paper lantern',
  ),
  black: picture(
    'med_01jcz7m3k8e4rt5v6w7x8y9za4',
    square('#e5e7eb', '#111827'),
    'Black paper lantern',
  ),
  detail: picture(
    'med_01jcz7m3k8e4rt5v6w7x8y9za5',
    square('#fef3c7', '#b45309'),
    'Lantern seen from above',
  ),
  lamp: picture('med_01jcz7m3k8e4rt5v6w7x8y9za6', square('#f5f5f4', '#78350f'), 'Oak desk lamp'),
  mug: picture('med_01jcz7m3k8e4rt5v6w7x8y9za7', square('#e0f2fe', '#0369a1'), 'Ceramic mug'),
  wide: picture(
    'med_01jcz7m3k8e4rt5v6w7x8y9za8',
    { width: 1600, height: 900, base: '#ede9fe', shape: '#6d28d9' },
    'Lanterns glowing in a dark room',
  ),
  living: picture(
    'med_01jcz7m3k8e4rt5v6w7x8y9za9',
    square('#fae8ff', '#a21caf'),
    'A sofa with cushions',
  ),
} as const;

const SIZES = ['S', 'M', 'L'] as const;
const COLORS = ['Red', 'Green', 'Blue', 'Black'] as const;
const COLOR_IMAGES: Readonly<Record<(typeof COLORS)[number], StorefrontImage>> = {
  Red: images.red,
  Green: images.green,
  Blue: images.blue,
  Black: images.black,
};
const SIZE_PRICES = { S: 2_400, M: 2_800, L: 3_200 } as const;

/** Every size in every color, but L / Black does not exist; M / Green and every Blue are sold out. */
const lanternVariants: StorefrontVariant[] = SIZES.flatMap((size, row) =>
  COLORS.flatMap((color, column): StorefrontVariant[] =>
    size === 'L' && color === 'Black'
      ? []
      : [
          {
            id: `var_01jcz7m3k8e4rt5v6w7x8y9z${String(row)}${String(column)}`,
            title: `${size} / ${color}`,
            sku: `LAN-${size}-${color.toUpperCase()}`,
            options: [size, color],
            price: usd(SIZE_PRICES[size]),
            // The red ones are on sale.
            compareAtPrice: color === 'Red' ? usd(SIZE_PRICES[size] + 800) : null,
            available: !(color === 'Blue' || (size === 'M' && color === 'Green')),
            imageId: COLOR_IMAGES[color].id,
            metafields: [],
          },
        ],
  ),
);

function summaryOf(product: StorefrontProduct): StorefrontProductSummary {
  const {
    id,
    handle,
    title,
    vendor,
    featuredImage,
    price,
    compareAtPrice,
    priceVaries,
    available,
    rating,
    options,
    images: pictures,
    variants,
  } = product;
  return {
    id,
    handle,
    title,
    vendor,
    featuredImage,
    price,
    compareAtPrice,
    priceVaries,
    available,
    rating,
    secondImage: pictures[1] ?? null,
    options,
    variants: variants.map((variant) => ({
      id: variant.id,
      options: variant.options,
      available: variant.available,
    })),
  };
}

function simpleProduct(
  id: string,
  {
    handle,
    title,
    vendor,
    image,
    price,
    available,
  }: {
    handle: string;
    title: string;
    vendor: string | null;
    image: StorefrontImage | null;
    price: Money;
    available: boolean;
  },
): StorefrontProduct {
  return {
    id,
    handle,
    title,
    vendor,
    featuredImage: image,
    price,
    compareAtPrice: null,
    priceVaries: false,
    available,
    rating: null,
    secondImage: null,
    metafields: [],
    descriptionHtml: html(`<p>${title}, made to last.</p>`),
    productType: null,
    tags: [],
    images: image === null ? [] : [image],
    options: [],
    variants: [
      {
        id: `var_${id.slice('prod_'.length)}`,
        title: 'Default',
        sku: null,
        options: [],
        price,
        compareAtPrice: null,
        available,
        imageId: image?.id ?? null,
        metafields: [],
      },
    ],
    seo: SEO,
    templateSuffix: null,
    publishedAt: UPDATED_AT,
    updatedAt: UPDATED_AT,
  };
}

/** The product with options and variants. */
const lantern: StorefrontProduct = {
  id: ids.lantern,
  handle: 'paper-lantern',
  title: 'Paper lantern',
  vendor: 'Lamp Works',
  featuredImage: images.red,
  price: usd(2_400),
  compareAtPrice: usd(3_200),
  priceVaries: true,
  available: true,
  rating: { average: 4.7, count: 3 },
  secondImage: images.green,
  metafields: [],
  descriptionHtml: html(
    '<p>Folded by hand from <strong>rice paper</strong> on a bamboo frame.</p>' +
      '<ul><li>Three sizes</li><li>Four colors</li></ul>',
  ),
  productType: 'Lantern',
  tags: ['paper', 'lighting'],
  images: [images.red, images.green, images.blue, images.black, images.detail],
  options: [
    { name: 'Size', values: [...SIZES] },
    { name: 'Color', values: [...COLORS] },
  ],
  variants: lanternVariants,
  seo: SEO,
  templateSuffix: null,
  publishedAt: UPDATED_AT,
  updatedAt: UPDATED_AT,
};

/** Of the lantern: long, short, and without a word. */
const reviews: readonly StorefrontReview[] = [
  {
    rating: 5,
    title: 'Warmer than the pictures',
    body: 'It hangs over our table and turns every dinner into a party.\n\nThe red one is the one to have.',
    authorName: 'Ada',
    createdAt: '2026-11-28T18:00:00.000Z',
  },
  {
    rating: 4,
    title: 'Lovely, and light',
    body: '',
    authorName: 'Noor',
    createdAt: '2026-11-20T09:30:00.000Z',
  },
  { rating: 5, title: '', body: '', authorName: 'Lin', createdAt: '2026-11-02T12:00:00.000Z' },
];

const products: readonly StorefrontProduct[] = [
  lantern,
  simpleProduct(ids.lamp, {
    handle: 'oak-desk-lamp',
    title: 'Oak desk lamp',
    vendor: 'Lamp Works',
    image: images.lamp,
    price: usd(8_900),
    available: false,
  }),
  simpleProduct(ids.mug, {
    handle: 'ceramic-mug',
    title: 'Ceramic mug with a name long enough to wrap onto a second line',
    vendor: null,
    image: images.mug,
    price: usd(1_800),
    available: true,
  }),
  simpleProduct(ids.throw, {
    handle: 'linen-throw',
    title: 'Linen throw',
    vendor: 'Weavers',
    image: null,
    price: usd(6_400),
    available: true,
  }),
];

function collection(
  id: string,
  handle: string,
  title: string,
  image: StorefrontImage | null,
): StorefrontCollection {
  return {
    id,
    handle,
    title,
    descriptionHtml: html(`<p>Everything in ${title.toLowerCase()}, chosen with care.</p>`),
    image,
    metafields: [],
    seo: SEO,
    templateSuffix: null,
    updatedAt: UPDATED_AT,
  };
}

const lighting = collection(ids.lighting, 'lighting', 'Lighting', images.wide);

const collections: readonly StorefrontCollection[] = [
  lighting,
  collection(ids.kitchen, 'kitchen', 'Kitchen', images.mug),
  collection(ids.living, 'living', 'Living', null),
];

const menus: readonly StorefrontMenu[] = [
  {
    id: ids.menu,
    handle: 'main-menu',
    title: 'Main menu',
    items: [
      { title: 'Home', href: '/', items: [] },
      {
        title: 'Lighting',
        href: '/collections/lighting',
        items: [
          { title: 'Lanterns', href: '/products/paper-lantern', items: [] },
          { title: 'Desk lamps', href: '/products/oak-desk-lamp', items: [] },
        ],
      },
      { title: 'Kitchen', href: '/collections/kitchen', items: [] },
      { title: 'About us', href: '/pages/about', items: [] },
    ],
  },
  {
    id: ids.footerMenu,
    handle: 'footer',
    title: 'Footer',
    items: [
      { title: 'Search', href: '/search', items: [] },
      { title: 'About us', href: '/pages/about', items: [] },
      { title: 'Refund policy', href: '/policies/refund', items: [] },
    ],
  },
];

const pages: readonly StorefrontPage[] = [
  {
    id: ids.page,
    handle: 'about',
    title: 'About us',
    bodyHtml: html('<p>We have made lamps in a small workshop since 1999.</p>'),
    seo: SEO,
    templateSuffix: null,
    updatedAt: UPDATED_AT,
  },
];

const blog: StorefrontBlog = {
  id: ids.blog,
  handle: 'journal',
  title: 'Journal',
  seo: SEO,
  templateSuffix: null,
  updatedAt: UPDATED_AT,
};

const ARTICLES = [
  ['How a paper lantern is made', images.red],
  ['Three ways to light a small room', images.wide],
  ['Caring for stoneware', images.mug],
] as const;

/** Newest first. */
const articles: readonly StorefrontArticle[] = ARTICLES.map(([title, image], index) => ({
  id: index === 0 ? ids.article : ids.article.replace(/1$/, String(index + 1)),
  handle: title.toLowerCase().replaceAll(' ', '-'),
  blog: { id: blog.id, handle: blog.handle, title: blog.title },
  title,
  excerpt: 'Each one takes an afternoon, and a pair of steady hands.',
  authorName: 'Ada Lovelace',
  tags: ['Workshop'],
  image,
  publishedAt: `2026-11-${String(28 - index)}T09:00:00.000Z`,
  bodyHtml: html('<h2>In the workshop</h2><p>It begins with a <strong>single</strong> sheet.</p>'),
  seo: SEO,
  templateSuffix: null,
  updatedAt: UPDATED_AT,
}));

function samplePolicy(type: PolicyType): StorefrontPolicy {
  return {
    type,
    bodyHtml: html('<h2>In short</h2><p>Write to us and we will put it right.</p>'),
    updatedAt: UPDATED_AT,
  };
}

/** Of no app that exists: a frame that shows nothing, and asks nobody for anything. */
const appBlocks: NonNullable<StoreInfo['appBlocks']> = Object.freeze([
  { id: 'app_01h455vb4pex5vsknk084sn02q/size-guide', name: 'Size guide', url: 'about:blank' },
]);

/** What the sample store holds, for tests that check what sections show. */
export const SAMPLE = Object.freeze({
  appBlocks,
  ids,
  images,
  products,
  collections,
  menus,
  pages,
  blog,
  articles,
  policies: POLICY_TYPES,
  /** The product with options and variants. */
  product: lantern,
  collection: lighting,
});

/**
 * A store made up for the playground, a theme's demo and tests. The lists of `fill` go round: the
 * first setting of a kind gets the first value, the next one the second.
 */
export interface SampleStore {
  readonly name: string;
  readonly products: readonly StorefrontProduct[];
  /** Each holds every product. */
  readonly collections: readonly StorefrontCollection[];
  readonly menus: readonly StorefrontMenu[];
  readonly pages: readonly StorefrontPage[];
  readonly blog: StorefrontBlog;
  /** Newest first. */
  readonly articles: readonly StorefrontArticle[];
  /** Of the product its page shows. */
  readonly reviews: readonly StorefrontReview[];
  /** Every image that `fill` names, besides those of products and collections. */
  readonly images: readonly StorefrontImage[];
  /** What the search page looks for. */
  readonly words: string;
  /** What settings get that nobody filled in. */
  readonly fill: {
    /** Of a section. */
    readonly images: readonly StorefrontImage[];
    /** Of a block. */
    readonly blockImages: readonly StorefrontImage[];
    readonly headings: readonly string[];
    readonly labels: readonly string[];
    readonly lines: readonly string[];
    readonly richText: readonly string[];
    /**
     * Stored values for settings of themes for this kind of store, before all others: by the type of
     * the section or block and the key (`promise.detail`), or by the key alone. `null` leaves the
     * setting empty, as a shop would that has nothing to say there.
     */
    readonly named?: Readonly<Record<string, readonly unknown[] | null>>;
    /** By their identifiers, for settings that name one. */
    readonly products: readonly string[];
  };
}

export const LAMP_WORKS: SampleStore = Object.freeze({
  name: 'Lamp Works',
  products,
  collections,
  menus,
  pages,
  blog,
  articles,
  reviews,
  images: Object.values(images),
  words: 'lantern',
  fill: {
    images: [images.wide],
    blockImages: [images.mug],
    headings: ['Light for every room'],
    labels: ['Shop now'],
    lines: ['Free shipping on orders over $50'],
    richText: ['<p>Each lantern is folded by hand from <strong>rice paper</strong>, then lit.</p>'],
    products: [ids.lantern],
  },
});

/** The product a store's product page shows, and the collection its collection page shows. */
function firstOf<T>(items: readonly T[]): T {
  const [first] = items;
  if (first === undefined) throw new Error('A sample store has at least one of each');
  return first;
}

function find<T extends { readonly id: string; readonly handle: string }>(
  items: readonly T[],
  reference: Reference,
): T | null {
  return (
    items.find(
      (item) => ('id' in reference ? item.id : item.handle) === Object.values(reference)[0],
    ) ?? null
  );
}

const byIds = <T extends { readonly id: string }>(items: readonly T[], wanted: readonly string[]) =>
  wanted.flatMap((id) => items.filter((item) => item.id === id));

type FacetValues = { value: string; count: number }[];

/** How often each value occurs, the most frequent first. */
function counted(values: readonly string[]): FacetValues {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : 1));
}

function matches(product: StorefrontProduct, listing: ProductListing): boolean {
  const { vendors, productTypes, tags, options, available, price } = listing;
  const some = (wanted: readonly string[], value: string | null) =>
    wanted.length === 0 || (value !== null && wanted.includes(value));
  return (
    some(vendors, product.vendor) &&
    some(productTypes, product.productType) &&
    (tags.length === 0 || product.tags.some((tag) => tags.includes(tag))) &&
    options.every(
      ({ name, values }) =>
        values.length === 0 ||
        product.options.some(
          (option) =>
            option.name.toLowerCase() === name.toLowerCase() &&
            option.values.some((value) => values.includes(value)),
        ),
    ) &&
    (available === null || product.available === available) &&
    (price.min === null || product.price.amount >= price.min) &&
    (price.max === null || product.price.amount <= price.max)
  );
}

/** The facets of `shown`, counted plainly: the sample store is too small to need more. */
function sampleFacets(shown: readonly StorefrontProduct[]): StorefrontFacets {
  const prices = shown.map(({ price }) => price);
  const lowest = prices.reduce<Money | null>(
    (low, price) => (low === null || price.amount < low.amount ? price : low),
    null,
  );
  const highest = prices.reduce<Money | null>(
    (high, price) => (high === null || price.amount > high.amount ? price : high),
    null,
  );
  const names = [...new Set(shown.flatMap(({ options }) => options.map(({ name }) => name)))];
  return {
    vendors: counted(shown.flatMap(({ vendor }) => (vendor === null ? [] : [vendor]))),
    productTypes: counted(
      shown.flatMap(({ productType }) => (productType === null ? [] : [productType])),
    ),
    tags: counted(shown.flatMap(({ tags }) => tags)),
    availability: {
      available: shown.filter(({ available }) => available).length,
      unavailable: shown.filter(({ available }) => !available).length,
    },
    price: lowest === null || highest === null ? null : { min: lowest, max: highest },
    options: names.map((name) => ({
      name,
      values: counted(
        shown.flatMap(({ options }) =>
          options.filter((option) => option.name === name).flatMap(({ values }) => values),
        ),
      ),
    })),
  };
}

const SORT_KEYS = {
  title: (product: StorefrontProduct) => product.title,
  price: (product: StorefrontProduct) => product.price.amount,
  createdAt: (product: StorefrontProduct) => product.publishedAt ?? '',
} as const;

/** A page of `all` as `listing` asks; its cursor is the offset where the page starts. */
function samplePage(
  all: readonly StorefrontProduct[],
  listing: ProductListing,
  { limit = 24, facets = false }: ListingOptions,
): ListingPage & { readonly total: number } {
  const shown = all.filter((product) => matches(product, listing));
  if (listing.sort !== null) {
    const descending = listing.sort.startsWith('-');
    // Verified boundary: a sort is a field of `SORT_KEYS`, with or without `-`.
    const key =
      SORT_KEYS[(descending ? listing.sort.slice(1) : listing.sort) as keyof typeof SORT_KEYS];
    shown.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0) * (descending ? -1 : 1));
  }
  const offset = Number(listing.cursor ?? 0) || 0;
  const end = offset + limit;
  return {
    products: shown.slice(offset, end).map(summaryOf),
    facets: facets ? sampleFacets(shown) : null,
    nextCursor: end < shown.length ? String(end) : null,
    total: shown.length,
  };
}

/** Answers immediately from the sample store; every collection holds every product. */
export function sampleStorefront({
  products,
  collections,
  menus,
  pages,
  blog,
  articles,
  reviews,
}: SampleStore = LAMP_WORKS): StorefrontClient {
  const reviewed = firstOf(products).id;
  const summaries = products.map(summaryOf);
  return Object.freeze({
    products: Object.freeze({
      get: (reference: Reference) => Promise.resolve(find(products, reference)),
      list: (wanted: readonly string[]) => Promise.resolve(byIds(summaries, wanted)),
      recommendations: (productId: string, { limit = 4 } = {}) =>
        Promise.resolve(summaries.filter(({ id }) => id !== productId).slice(0, limit)),
      reviews: (productId: string, { limit = reviews.length } = {}) =>
        Promise.resolve({
          rating: products.find(({ id }) => id === productId)?.rating ?? null,
          reviews: productId === reviewed ? reviews.slice(0, limit) : [],
        }),
    }),
    collections: Object.freeze({
      get: (reference: Reference) => Promise.resolve(find(collections, reference)),
      list: (wanted: readonly string[]) => Promise.resolve(byIds(collections, wanted)),
      all: ({ limit = collections.length } = {}) => Promise.resolve(collections.slice(0, limit)),
      products: (collectionId: string, { limit = summaries.length } = {}) =>
        Promise.resolve(
          collections.some(({ id }) => id === collectionId) ? summaries.slice(0, limit) : [],
        ),
      listing: (collectionId: string, listing: ProductListing, options: ListingOptions = {}) =>
        Promise.resolve(
          collections.some(({ id }) => id === collectionId)
            ? { ...samplePage(products, listing, options), filtersUnavailable: false }
            : null,
        ),
    }),
    search: Object.freeze({
      products: (q: string, listing: ProductListing, options: ListingOptions = {}) => {
        const words = q.toLowerCase().split(/\s+/u);
        const found = products.filter(({ title, vendor, productType, tags }) =>
          words.every((word) =>
            [title, vendor ?? '', productType ?? '', ...tags].some((text) =>
              text.toLowerCase().includes(word),
            ),
          ),
        );
        return Promise.resolve({
          status: 'found' as const,
          ...samplePage(found, listing, options),
        });
      },
    }),
    menus: Object.freeze({
      get: (reference: Reference) => Promise.resolve(find(menus, reference)),
    }),
    pages: Object.freeze({
      get: (reference: Reference) => Promise.resolve(find(pages, reference)),
      list: (wanted: readonly string[]) => Promise.resolve(byIds(pages, wanted)),
    }),
    blogs: Object.freeze({
      get: (reference: Reference) => Promise.resolve(find([blog], reference)),
      all: () => Promise.resolve([blog]),
      articles: (reference: Reference, { limit = articles.length } = {}) =>
        Promise.resolve(
          find([blog], reference) === null
            ? null
            : { articles: articles.slice(0, limit), nextCursor: null },
        ),
      article: (_blog: Reference, reference: Reference) =>
        Promise.resolve(find(articles, reference)),
    }),
    policies: Object.freeze({
      get: (type: PolicyType) => Promise.resolve(samplePolicy(type)),
    }),
  });
}

/** What `sampleDocument`'s references resolve to: the sample images and the sample resources. */
export function sampleReferences(store: SampleStore = LAMP_WORKS): References {
  const product = firstOf(store.products);
  const shown = firstOf(store.collections);
  return {
    images: new Map(store.images.map((image) => [image.id, image] as const)),
    links: new Map([
      [linkKey({ type: 'product', id: product.id }), `/products/${product.handle}`],
      [linkKey({ type: 'collection', id: shown.id }), `/collections/${shown.handle}`],
    ]),
  };
}

/** Counts the settings filled so far, so that lists of values go round. */
interface Turn {
  /** The next value of `list`, by turns for each list. */
  readonly next: <T>(list: readonly T[]) => T | undefined;
}

function turns(): Turn {
  const taken = new Map<readonly unknown[], number>();
  return {
    next: (list) => {
      const index = taken.get(list) ?? 0;
      taken.set(list, index + 1);
      return list[index % list.length];
    },
  };
}

/** Sample text for a text setting, by what its key suggests. */
function sampleText(
  key: string,
  kind: string,
  { fill }: SampleStore,
  { next }: Turn,
): string | undefined {
  if (kind === 'richtext') return next(fill.richText);
  // Substrings, not regular expressions: keys are the theme's own, but plain matching is simpler.
  const name = key.toLowerCase();
  if (name.includes('label')) return next(fill.labels);
  if (name.includes('heading') || name.includes('title')) return next(fill.headings);
  return next(fill.lines);
}

/** Where a value goes: in a block or in the section itself, of which store, and whose turn it is. */
interface Filling {
  /** Of the section or the block. */
  readonly type: string;
  readonly nested: boolean;
  readonly store: SampleStore;
  readonly turn: Turn;
}

/**
 * A setting's sample value when the stored settings leave it empty: an image, a resource of the
 * sample store, a link, or text. `undefined` keeps the default.
 */
function sampleValue(
  key: string,
  descriptor: SettingDescriptor,
  { nested, store, turn }: Filling,
): unknown {
  const { fill } = store;
  switch (descriptor.kind) {
    case 'image':
      return { mediaId: turn.next(nested ? fill.blockImages : fill.images)?.id };
    case 'collection':
      return firstOf(store.collections).id;
    case 'product':
      return turn.next(fill.products);
    case 'product_list':
      return store.products.slice(0, 4).map(({ id }) => id);
    case 'menu':
      return firstOf(store.menus).id;
    case 'page':
      return firstOf(store.pages).id;
    case 'blog':
      return store.blog.id;
    case 'link':
      return { type: 'collection', id: firstOf(store.collections).id };
    case 'text':
    case 'textarea':
    case 'richtext':
      return descriptor.default === undefined
        ? sampleText(key, descriptor.kind, store, turn)
        : undefined;
    case 'video_url':
      return 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
    case 'app_block':
      return appBlocks[0]?.id;
    case 'html':
      return '<p>A booking form of another service.</p>';
    case 'date_time':
      // Far ahead, so that a countdown counts whenever the page is looked at.
      return '2099-12-31T23:00:00.000Z';
    case 'css':
    case 'number':
    case 'range':
    case 'checkbox':
    case 'select':
    case 'segmented':
    case 'color':
    case 'color_scheme':
    case 'font':
    case 'alignment':
    case 'spacing':
    case 'collection_list':
      // Their defaults show them; a list of collections the sections fall back from.
      return undefined;
  }
}

function namedValues(
  { type, store: { fill } }: Filling,
  key: string,
): readonly unknown[] | null | undefined {
  const { named = {} } = fill;
  const name = [`${type}.${key}`, key].find((candidate) => Object.hasOwn(named, candidate));
  return name === undefined ? undefined : named[name];
}

function filled(
  schema: SettingsManifest,
  stored: Readonly<Record<string, unknown>>,
  filling: Filling,
): Record<string, unknown> {
  const settings: Record<string, unknown> = { ...stored };
  for (const [key, descriptor] of Object.entries(schema)) {
    if (key in settings) continue;
    const own = namedValues(filling, key);
    if (own === null) continue;
    const value =
      own === undefined ? sampleValue(key, descriptor, filling) : filling.turn.next(own);
    if (value !== undefined) settings[key] = value;
  }
  return settings;
}

/**
 * The document with sample references and text in every setting its sections and blocks leave
 * empty, so that each shows what it can (the playground's templates).
 */
export function withSampleSettings(
  manifest: ThemeManifest,
  document: TemplateDocument,
  store: SampleStore = LAMP_WORKS,
): TemplateDocument {
  const turn = turns();
  const sections = Object.entries(document.sections).map(([id, section]) => {
    const schema = manifest.sections[section.type]?.settings ?? {};
    const blocks = Object.entries(section.blocks ?? {}).map(([blockId, block]) => {
      const blockSchema = manifest.blocks[block.type]?.settings ?? {};
      return [
        blockId,
        {
          ...block,
          settings: filled(blockSchema, block.settings ?? {}, {
            type: block.type,
            nested: true,
            store,
            turn,
          }),
        },
      ] as const;
    });
    return [
      id,
      {
        ...section,
        settings: filled(schema, section.settings ?? {}, {
          type: section.type,
          nested: false,
          store,
          turn,
        }),
        ...(section.blocks === undefined ? {} : { blocks: Object.fromEntries(blocks) }),
      },
    ] as const;
  });
  return { ...document, sections: Object.fromEntries(sections) };
}

/**
 * A template of one section as its preset configures it (storefront §14 Testing: the playground
 * renders every preset). With `fill`, settings the preset leaves empty get sample references and
 * text, so that the section shows what it can; without, the section shows its empty state.
 */
export function sampleDocument(
  manifest: ThemeManifest,
  type: string,
  presetIndex: number,
  { fill, store = LAMP_WORKS }: { readonly fill: boolean; readonly store?: SampleStore },
): TemplateDocument {
  const section = manifest.sections[type];
  if (section === undefined) throw new Error(`The theme has no section ${type}`);
  const preset = section.presets[presetIndex];
  const blocks = (preset?.blocks ?? []).map(
    (block, index) =>
      [`b${String(index)}`, { type: block.type, settings: block.settings }] as const,
  );
  const document: TemplateDocument = {
    schemaVersion: 1,
    sections: {
      [type]: {
        type,
        settings: preset?.settings ?? {},
        blocks: Object.fromEntries(blocks),
        blockOrder: blocks.map(([id]) => id),
      },
    },
    order: [type],
  };
  return fill ? withSampleSettings(manifest, document, store) : document;
}

/**
 * Where the playground renders a template: its key, and the sample resource a route of that
 * template names (`/products/paper-lantern` for `product`).
 */
export function sampleRoute(
  templateKey: TemplateKey,
  { products, collections, pages, blog, articles, words }: SampleStore = LAMP_WORKS,
): RouteContext {
  const type = templateTypeOf(templateKey);
  const named = <T extends string>(kind: T, items: readonly { id: string; handle: string }[]) => {
    const { id, handle } = firstOf(items);
    return { type: kind, id, handle };
  };
  const resource: RouteContext['resource'] =
    type === 'product'
      ? named('product', products)
      : type === 'collection'
        ? named('collection', collections)
        : type === 'page'
          ? named('page', pages)
          : type === 'policy'
            ? { type: 'policy', id: 'refund', handle: 'refund' }
            : type === 'blog'
              ? named('blog', [blog])
              : type === 'article'
                ? {
                    ...named('article', articles),
                    blog: { id: blog.id, handle: blog.handle },
                  }
                : null;
  const path =
    resource === null
      ? type === 'index'
        ? '/'
        : `/${String(type)}`
      : resource.type === 'article'
        ? `/blogs/${blog.handle}/${resource.handle}`
        : `/${resource.type === 'policy' ? 'policies' : `${resource.type}s`}/${resource.handle}`;
  return {
    templateKey,
    path,
    resource,
    searchParams: type === 'search' ? { q: words } : {},
    query: type === 'search' ? { q: [words] } : {},
  };
}
