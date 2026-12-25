// What search engines and link previews are told about a store's pages (storefront §6 step 8;
// P3.7.4, P3.8.1): the title, the description, the canonical address, Open Graph and robots, made
// by the platform from the page's data, whatever the theme. A resource's own SEO title and
// description come first, then its title and the start of its text, then a sentence of the
// platform's catalog. The home page's title and description are the merchant's (Online store →
// Preferences), or the store's name and a sentence with it.
//
// A collection filtered, sorted or past its first page is a view of the collection, so it is not
// indexed and names the collection as its canonical page; links on it are still followed. Search
// results are never indexed.
import { StorefrontImage as ImageSchema } from '@sb/contracts';
import type { Metadata } from 'next';

import type {
  StorefrontArticle,
  StorefrontBlog,
  StorefrontCollection,
  StorefrontImage,
  StorefrontPage,
  StorefrontPolicy,
  StorefrontProduct,
} from '@sb/theme-sdk';
import { LISTING_PARAMETERS } from '@sb/theme-sdk/runtime';

import type { Translator } from '../i18n.ts';
import type { StoreProfile } from '../stores/host.ts';
import { articleAddress, feedPath } from './feed.ts';
import { excerpt, plainText } from './plain-text.ts';
import { POLICY_TITLES, policyPath } from './policies.ts';
import type { RouteMatch } from './routes.ts';

/** What a page shows, as far as its metadata goes. */
export type PageSubject =
  | { readonly kind: 'product'; readonly product: StorefrontProduct }
  | { readonly kind: 'collection'; readonly collection: StorefrontCollection }
  | { readonly kind: 'policy'; readonly policy: StorefrontPolicy }
  | { readonly kind: 'page'; readonly page: StorefrontPage }
  | { readonly kind: 'blog'; readonly blog: StorefrontBlog }
  | { readonly kind: 'article'; readonly article: StorefrontArticle }
  /** A page of the route table that names no resource, such as home or search. */
  | { readonly kind: 'route' }
  /** No page: the route matches nothing, or its resource is not there. */
  | { readonly kind: 'not-found' };

/** Search engines show about this many characters of a description. */
const DESCRIPTION_MAX = 160;

/** The widest version of an image offered to link previews. */
const PREVIEW_IMAGE_MAX_WIDTH = 1200;

/** The parameters of a blog's page: a tag, or a page of older articles. */
const BLOG_PARAMETERS = ['tag', 'after'];

const VIEW: Metadata['robots'] = { index: false, follow: true };

/** A page as described before it becomes Next.js metadata. */
interface PageDescription {
  /** The page's own title; `null` on the home page, which is titled with the store's name. */
  readonly title: string | null;
  readonly description: string | null;
  /** The path search engines should index the page under; `null` for none. */
  readonly canonicalPath: string | null;
  readonly image: StorefrontImage | null;
  /** Whether the page is a view of another, or shows search results. */
  readonly view: boolean;
  /** The path of the page's feed, for readers to find. */
  readonly feed: string | null;
  /** When it was published, for an article. */
  readonly publishedAt: string | null;
}

function textOf(html: string): string | null {
  const text = excerpt(plainText(html), DESCRIPTION_MAX);
  return text === '' ? null : text;
}

function describe(
  match: RouteMatch,
  subject: PageSubject,
  {
    query,
    store,
    t,
  }: {
    readonly query: Readonly<Record<string, readonly string[]>>;
    readonly store: StoreProfile;
    readonly t: Translator;
  },
): PageDescription {
  const page = {
    title: null,
    description: null,
    canonicalPath: null,
    image: null,
    view: false,
    feed: null,
    publishedAt: null,
  } satisfies PageDescription;
  if (match.kind === 'not-found' || subject.kind === 'not-found') {
    return { ...page, title: t('storefront.seo.notFound') };
  }
  if (subject.kind === 'product') {
    const { product } = subject;
    return {
      ...page,
      title: product.seo.title ?? product.title,
      description:
        product.seo.description ??
        textOf(product.descriptionHtml) ??
        t('storefront.seo.product', { product: product.title, store: store.name }),
      canonicalPath: `/products/${encodeURIComponent(product.handle)}`,
      image: product.featuredImage ?? product.images[0] ?? null,
    };
  }
  if (subject.kind === 'collection') {
    const { collection } = subject;
    return {
      ...page,
      title: collection.seo.title ?? collection.title,
      description:
        collection.seo.description ??
        textOf(collection.descriptionHtml) ??
        t('storefront.seo.collection', { collection: collection.title, store: store.name }),
      canonicalPath: `/collections/${encodeURIComponent(collection.handle)}`,
      image: collection.image,
      view: LISTING_PARAMETERS.some((name) => (query[name] ?? []).length > 0),
    };
  }
  if (subject.kind === 'policy') {
    const { type, bodyHtml } = subject.policy;
    return {
      ...page,
      title: t(POLICY_TITLES[type]),
      description: textOf(bodyHtml),
      canonicalPath: policyPath(type),
    };
  }
  if (subject.kind === 'page') {
    const { page: shown } = subject;
    return {
      ...page,
      title: shown.seo.title ?? shown.title,
      description: shown.seo.description ?? textOf(shown.bodyHtml),
      canonicalPath: `/pages/${encodeURIComponent(shown.handle)}`,
    };
  }
  if (subject.kind === 'blog') {
    const { blog } = subject;
    return {
      ...page,
      title: blog.seo.title ?? blog.title,
      description:
        blog.seo.description ?? t('storefront.seo.blog', { blog: blog.title, store: store.name }),
      canonicalPath: `/blogs/${encodeURIComponent(blog.handle)}`,
      view: BLOG_PARAMETERS.some((name) => (query[name] ?? []).length > 0),
      feed: feedPath(blog.handle),
    };
  }
  if (subject.kind === 'article') {
    const { article } = subject;
    return {
      ...page,
      title: article.seo.title ?? article.title,
      description: article.seo.description ?? article.excerpt ?? textOf(article.bodyHtml),
      canonicalPath: articleAddress(article),
      image: article.image,
      feed: feedPath(article.blog.handle),
      publishedAt: article.publishedAt,
    };
  }
  if (match.templateKey === 'index') {
    return {
      ...page,
      description: store.home?.description ?? t('storefront.seo.home', { store: store.name }),
      canonicalPath: '/',
    };
  }
  if (match.templateKey === 'list-collections') {
    return {
      ...page,
      title: t('storefront.seo.collections'),
      description: t('storefront.seo.collectionsDescription', { store: store.name }),
      canonicalPath: '/collections',
    };
  }
  if (match.templateKey === 'password') return { ...page, view: true };
  if (match.templateKey === 'search') {
    const words = query.q?.[0]?.trim() ?? '';
    return {
      ...page,
      title:
        words === '' ? t('storefront.seo.search') : t('storefront.seo.searchFor', { query: words }),
      view: true,
    };
  }
  return page;
}

/** The version of an image a link preview shows: the widest up to 1,200 pixels. */
function previewImage(image: StorefrontImage) {
  const fitting = image.sizes.filter(({ width }) => width <= PREVIEW_IMAGE_MAX_WIDTH);
  const version = fitting.at(-1) ?? image.sizes[0] ?? { width: image.width, url: image.url };
  return {
    url: version.url,
    width: version.width,
    height: Math.round((version.width * image.height) / image.width),
    ...(image.alt === '' ? {} : { alt: image.alt }),
  };
}

/** The images a theme's global settings give every page (THM-004), whatever the theme. */
export interface BrandImages {
  readonly favicon: StorefrontImage | null;
  /** What a link preview shows of a page that has no image of its own. */
  readonly socialImage: StorefrontImage | null;
}

const NO_BRAND: BrandImages = { favicon: null, socialImage: null };

/** From the resolved settings, by the keys every theme gives them (storefront §4). */
export function brandImages(settings: Readonly<Record<string, unknown>>): BrandImages {
  const imageAt = (key: string) => ImageSchema.safeParse(settings[key]).data ?? null;
  return { favicon: imageAt('favicon'), socialImage: imageAt('socialImage') };
}

/** A favicon is shown at 16 to 64 pixels, on dense screens too. */
const FAVICON_WIDTH = 192;

function iconAddress(image: StorefrontImage): string {
  return image.sizes.find(({ width }) => width >= FAVICON_WIDTH)?.url ?? image.url;
}

/** `en-US` as Open Graph writes it: `en_US`. */
function openGraphLocale(locale: string): string {
  return locale.replace('-', '_');
}

/**
 * The metadata of a store's page at `match`, showing `subject`, for the address `origin` and the
 * query it was asked with.
 */
export function pageMetadata(
  match: RouteMatch,
  subject: PageSubject,
  {
    query,
    store,
    origin,
    t,
    brand = NO_BRAND,
  }: {
    readonly query: Readonly<Record<string, readonly string[]>>;
    readonly store: StoreProfile;
    readonly brand?: BrandImages;
    /** Such as `https://lamps.example`, without a trailing `/`. */
    readonly origin: string;
    readonly t: Translator;
  },
): Metadata {
  const page = describe(match, subject, { query, store, t });
  // The home page is titled as the merchant wrote, whole (Online store → Preferences).
  const homeTitle =
    match.kind === 'template' && match.templateKey === 'index' ? store.home?.title : null;
  const title = page.title === null ? (homeTitle ?? store.name) : `${page.title} – ${store.name}`;
  const url = page.canonicalPath === null ? null : `${origin}${page.canonicalPath}`;
  const shown = page.image ?? brand.socialImage;
  const image = shown === null ? null : previewImage(shown);
  return {
    title: { absolute: title },
    ...(page.description === null ? {} : { description: page.description }),
    ...(url === null
      ? {}
      : {
          alternates: {
            canonical: url,
            ...(page.feed === null
              ? {}
              : { types: { 'application/rss+xml': `${origin}${page.feed}` } }),
          },
        }),
    ...(page.view ? { robots: VIEW } : {}),
    ...(brand.favicon === null ? {} : { icons: { icon: iconAddress(brand.favicon) } }),
    openGraph: {
      title,
      ...(page.description === null ? {} : { description: page.description }),
      ...(url === null ? {} : { url }),
      siteName: store.name,
      locale: openGraphLocale(store.defaultLocale),
      // A product says `product` itself (`ProductOpenGraph`): Next.js writes only the types it knows.
      ...(page.publishedAt !== null
        ? { type: 'article' as const, publishedTime: page.publishedAt }
        : subject.kind === 'product'
          ? {}
          : { type: 'website' as const }),
      ...(image === null ? {} : { images: [image] }),
    },
    twitter: {
      card: image === null ? 'summary' : 'summary_large_image',
      title,
      ...(page.description === null ? {} : { description: page.description }),
      ...(image === null ? {} : { images: [image] }),
    },
  };
}
