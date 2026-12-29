// The structured data of a store's pages (storefront §6 step 8; P3.8.2): JSON-LD in the
// vocabulary of schema.org, as Google's rich results read it, made by the platform from the page's
// data. The home page describes the store and its search; a product its offers, one per variant;
// a collection, a page and the list of collections where they sit; an article what it is (CNT-003).
import { decimalAmount, isCurrencyCode, money } from '@sb/core';
import type { StorefrontArticle, StorefrontProduct } from '@sb/theme-sdk';
import type {
  BlogPosting,
  BreadcrumbList,
  ListItem,
  Offer,
  Organization,
  Product,
  Thing,
  WebSite,
  WithContext,
} from 'schema-dts';

import type { Translator } from '../i18n.ts';
import type { StoreProfile } from '../stores/host.ts';
import { articleAddress } from './feed.ts';
import type { PageSubject } from './metadata.ts';
import { plainText } from './plain-text.ts';
import { POLICY_TITLES, policyPath } from './policies.ts';
import type { RouteMatch } from '@sb/theme-sdk/runtime';

type JsonLd = WithContext<Thing>;

/** The product page's parameter that names a variant, as the reference theme's form writes it. */
const VARIANT_PARAMETER = 'variant';

/** Google reads at most this many characters of a description. */
const DESCRIPTION_MAX = 5_000;

const IN_STOCK = 'https://schema.org/InStock';
const OUT_OF_STOCK = 'https://schema.org/OutOfStock';
const NEW_CONDITION = 'https://schema.org/NewCondition';

interface Place {
  readonly origin: string;
  readonly store: StoreProfile;
  readonly t: Translator;
}

function breadcrumbs(items: readonly { name: string; url: string }[]): WithContext<BreadcrumbList> {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map(({ name, url }, index): ListItem => ({
      '@type': 'ListItem',
      position: index + 1,
      name,
      item: url,
    })),
  };
}

function home({ origin, store }: Place): JsonLd[] {
  const url = `${origin}/`;
  const organization: WithContext<Organization> = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${url}#organization`,
    name: store.name,
    url,
  };
  const website: WithContext<WebSite> = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${url}#website`,
    name: store.name,
    url,
    publisher: { '@id': `${url}#organization` },
    inLanguage: store.defaultLocale,
    potentialAction: {
      '@type': 'SearchAction',
      target: { '@type': 'EntryPoint', urlTemplate: `${origin}/search?q={search_term_string}` },
      // schema-dts has no type for this property, which Google documents for the search box.
      ...({ 'query-input': 'required name=search_term_string' } as object),
    },
  };
  return [organization, website];
}

/** The widest version of each image, the featured one first. */
function imagesOf(product: StorefrontProduct): string[] {
  const featured = product.featuredImage?.id;
  const ordered = [
    ...product.images.filter(({ id }) => id === featured),
    ...product.images.filter(({ id }) => id !== featured),
  ];
  return ordered.map((image) => image.sizes.at(-1)?.url ?? image.url);
}

function productData(product: StorefrontProduct, { origin, t }: Place): JsonLd[] {
  const url = `${origin}/products/${encodeURIComponent(product.handle)}`;
  const single = product.variants.length === 1;
  const offers = product.variants.flatMap((variant): Offer[] => {
    const { currency } = variant.price;
    if (!isCurrencyCode(currency)) return [];
    const variantUrl = new URL(url);
    if (!single) variantUrl.searchParams.set(VARIANT_PARAMETER, variant.id);
    return [
      {
        '@type': 'Offer',
        url: variantUrl.href,
        ...(single ? {} : { name: variant.title }),
        ...(variant.sku === null ? {} : { sku: variant.sku }),
        price: decimalAmount(money(variant.price.amount, currency)),
        priceCurrency: currency,
        availability: variant.available ? IN_STOCK : OUT_OF_STOCK,
        itemCondition: NEW_CONDITION,
        seller: { '@id': `${origin}/#organization` },
      },
    ];
  });
  const description = plainText(product.descriptionHtml).slice(0, DESCRIPTION_MAX);
  const sku = single ? product.variants[0]?.sku : null;
  const data: WithContext<Product> = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': `${url}#product`,
    name: product.title,
    url,
    ...(description === '' ? {} : { description }),
    ...(product.images.length === 0 ? {} : { image: imagesOf(product) }),
    ...(product.vendor === null ? {} : { brand: { '@type': 'Brand', name: product.vendor } }),
    ...(product.productType === null ? {} : { category: product.productType }),
    ...(sku === null || sku === undefined ? {} : { sku }),
    offers,
    // Of reviews by buyers, which the page shows (CAT-011).
    ...(product.rating === null
      ? {}
      : {
          aggregateRating: {
            '@type': 'AggregateRating',
            ratingValue: product.rating.average,
            reviewCount: product.rating.count,
          },
        }),
  };
  return [
    data,
    breadcrumbs([
      { name: t('storefront.seo.breadcrumbHome'), url: `${origin}/` },
      { name: product.title, url },
    ]),
  ];
}

const blogCrumb = ({ title, handle }: { title: string; handle: string }, origin: string) => ({
  name: title,
  url: `${origin}/blogs/${encodeURIComponent(handle)}`,
});

/** An article as Google's rich results read it (CNT-003), and where it sits. */
function articleData(
  article: StorefrontArticle,
  homeCrumb: { name: string; url: string },
  { origin, store }: Place,
): JsonLd[] {
  const url = `${origin}${articleAddress(article)}`;
  const publisher: Organization = {
    '@type': 'Organization',
    '@id': `${origin}/#organization`,
    name: store.name,
    url: `${origin}/`,
  };
  const { image, authorName, excerpt } = article;
  const data: WithContext<BlogPosting> = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    '@id': `${url}#article`,
    headline: article.title,
    url,
    mainEntityOfPage: url,
    datePublished: article.publishedAt,
    dateModified: article.updatedAt,
    inLanguage: store.defaultLocale,
    author: authorName === null ? publisher : { '@type': 'Person', name: authorName },
    publisher,
    ...(excerpt === null ? {} : { description: excerpt }),
    ...(image === null ? {} : { image: image.sizes.at(-1)?.url ?? image.url }),
    ...(article.tags.length === 0 ? {} : { keywords: article.tags.join(', ') }),
  };
  return [
    data,
    breadcrumbs([homeCrumb, blogCrumb(article.blog, origin), { name: article.title, url }]),
  ];
}

/**
 * The JSON-LD documents of a store's page at `match`, showing `subject`; none for a page that is
 * not there, nor for search results.
 */
export function structuredData(match: RouteMatch, subject: PageSubject, place: Place): JsonLd[] {
  const { origin, t } = place;
  const homeCrumb = { name: t('storefront.seo.breadcrumbHome'), url: `${origin}/` };
  const collectionsCrumb = { name: t('storefront.seo.collections'), url: `${origin}/collections` };
  switch (subject.kind) {
    case 'not-found':
      return [];
    case 'product':
      return productData(subject.product, place);
    case 'collection': {
      const { collection } = subject;
      return [
        breadcrumbs([
          homeCrumb,
          collectionsCrumb,
          {
            name: collection.title,
            url: `${origin}/collections/${encodeURIComponent(collection.handle)}`,
          },
        ]),
      ];
    }
    case 'page': {
      const { page } = subject;
      const url = `${origin}/pages/${encodeURIComponent(page.handle)}`;
      return [breadcrumbs([homeCrumb, { name: page.title, url }])];
    }
    case 'blog':
      return [breadcrumbs([homeCrumb, blogCrumb(subject.blog, origin)])];
    case 'article':
      return articleData(subject.article, homeCrumb, place);
    case 'policy': {
      const { type } = subject.policy;
      return [
        breadcrumbs([homeCrumb, { name: t(POLICY_TITLES[type]), url: origin + policyPath(type) }]),
      ];
    }
    case 'route':
      if (match.kind === 'not-found') return [];
      if (match.templateKey === 'index') return home(place);
      if (match.templateKey === 'list-collections') {
        return [breadcrumbs([homeCrumb, collectionsCrumb])];
      }
      return [];
  }
}

/** `<`, `>`, `&`, and the line and paragraph separators. */
const UNSAFE_IN_SCRIPT = /[<>&\u2028\u2029]/gu;

/**
 * JSON for a `<script type="application/ld+json">`: the characters that could end the script or
 * open markup in it are written as escapes, which JSON reads as the same text.
 */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value).replaceAll(UNSAFE_IN_SCRIPT, (character) => {
    const code = character.codePointAt(0) ?? 0;
    return `\\u${code.toString(16).padStart(4, '0')}`;
  });
}
