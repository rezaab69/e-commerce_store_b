// The Storefront API's bodies (API design §10.3), from what the catalog, the media library and
// inventory answer: money in the store's currency, identifiers as TypeIDs.
import {
  type CacheTag,
  cacheTags,
  type getStorefrontCollection,
  type getStorefrontProduct,
  type listStorefrontCollectionProducts,
  type listStorefrontReviews,
  type RouteReplyBody,
  SUMMARY_VARIANTS_MAX,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant, type Uuid } from '@sb/core';

import { storefrontImageOf } from '../../media/index.ts';
import type { ProductFacets } from '../../search/index.ts';
import type {
  CollectionCard,
  ProductCard,
  ProductPage,
  ReviewsPage,
} from '../application/storefront-reads.ts';
import { formerPrice, shownPrice } from '../domain/shown-price.ts';

type ProductBody = RouteReplyBody<typeof getStorefrontProduct, 200>;
type CollectionBody = RouteReplyBody<typeof getStorefrontCollection, 200>;
type CollectionProductsBody = RouteReplyBody<typeof listStorefrontCollectionProducts, 200>;
export type SummaryBody = CollectionProductsBody['data'][number];
type ImageBody = NonNullable<SummaryBody['featuredImage']>;
type MoneyBody = SummaryBody['price'];
type MetafieldBody = NonNullable<ProductBody['metafields']>[number];
type ReviewBody = RouteReplyBody<typeof listStorefrontReviews, 200>['data'][number];

type Image = NonNullable<ProductCard['image']>;

function moneyBody(amount: number, currency: string): MoneyBody {
  return { amount, currency };
}

function optionalMoney(amount: number | null, currency: string): MoneyBody | null {
  return amount === null ? null : moneyBody(amount, currency);
}

function imageBody(media: Image | null): ImageBody | null {
  return storefrontImageOf(media);
}

/** The images that are ready to be shown, in the order given. */
export function imagesBody(media: readonly Image[]): ImageBody[] {
  return media.flatMap((image) => imageBody(image) ?? []);
}

/** The average to one decimal place; amounts of stars, not of money. */
export function ratingBody(
  rating: ProductCard['rating'],
): NonNullable<SummaryBody['rating']> | null {
  if (rating === null) return null;
  return { average: Math.round((rating.sum / rating.count) * 10) / 10, count: rating.count };
}

function metafieldsBody(fields: ProductPage['metafields'], of: Uuid): MetafieldBody[] {
  return (fields.get(of) ?? []).map(({ key, name, type, value, image }) => ({
    key,
    name,
    type,
    value,
    image: imageBody(image),
  }));
}

export function reviewBody({
  rating,
  title,
  body,
  authorName,
  createdAt,
}: ReviewsPage['reviews'][number]): ReviewBody {
  return { rating, title, body, authorName, createdAt: createdAt.toISOString() };
}

export function summaryBody(card: ProductCard, currency: string): SummaryBody {
  const { product, forSale } = card;
  const { variants } = product;
  const price = shownPrice(variants);
  invariant(price !== null, `Product ${product.id} has a variant`);
  return {
    id: encodeTypeId(ID_PREFIXES.product, product.id),
    handle: product.handle,
    title: product.title,
    vendor: product.vendor,
    featuredImage: imageBody(card.image),
    price: moneyBody(price.amount, currency),
    compareAtPrice: optionalMoney(price.compareAtAmount, currency),
    priceVaries: price.varies,
    available: variants.some(({ id }) => forSale.get(id) === true),
    rating: ratingBody(card.rating),
    secondImage: imageBody(card.secondImage),
    options: product.options.map(({ name, values }) => ({ name, values: [...values] })),
    variants:
      variants.length > SUMMARY_VARIANTS_MAX
        ? []
        : variants.map(({ id, optionValues }) => ({
            id: encodeTypeId(ID_PREFIXES.variant, id),
            options: [...optionValues],
            available: forSale.get(id) === true,
          })),
  };
}

export function productBody(page: ProductPage, currency: string): ProductBody {
  const { product, images, forSale, rating, metafields } = page;
  return {
    ...summaryBody(
      { product, image: images[0] ?? null, secondImage: images[1] ?? null, forSale, rating },
      currency,
    ),
    descriptionHtml: product.descriptionHtml,
    productType: product.productType,
    tags: [...product.tags],
    images: images.flatMap((image) => imageBody(image) ?? []),
    variants: product.variants.map((variant) => ({
      id: encodeTypeId(ID_PREFIXES.variant, variant.id),
      title: variant.title,
      sku: variant.sku,
      options: [...variant.optionValues],
      price: moneyBody(variant.priceAmount, currency),
      compareAtPrice: optionalMoney(formerPrice(variant), currency),
      available: forSale.get(variant.id) === true,
      imageId: variant.mediaId === null ? null : encodeTypeId(ID_PREFIXES.media, variant.mediaId),
      metafields: metafieldsBody(metafields, variant.id),
    })),
    seo: { title: product.seoTitle, description: product.seoDescription },
    templateSuffix: product.templateSuffix,
    publishedAt: product.publishedAt?.toISOString() ?? null,
    updatedAt: product.updatedAt.toISOString(),
    metafields: metafieldsBody(metafields, product.id),
  };
}

export function collectionBody({ collection, image, metafields }: CollectionCard): CollectionBody {
  return {
    id: encodeTypeId(ID_PREFIXES.collection, collection.id),
    handle: collection.handle,
    title: collection.title,
    descriptionHtml: collection.descriptionHtml,
    image: imageBody(image),
    seo: { title: collection.seoTitle, description: collection.seoDescription },
    templateSuffix: collection.templateSuffix,
    updatedAt: collection.updatedAt.toISOString(),
    metafields: metafieldsBody(metafields, collection.id),
  };
}

export function facetsBody(
  facets: ProductFacets | null,
  currency: string,
): CollectionProductsBody['facets'] {
  if (facets === null) return null;
  const { price, ...rest } = facets;
  return {
    vendors: rest.vendors.map((value) => ({ ...value })),
    productTypes: rest.productTypes.map((value) => ({ ...value })),
    tags: rest.tags.map((value) => ({ ...value })),
    availability: { ...rest.availability },
    options: rest.options.map(({ name, values }) => ({
      name,
      values: values.map((value) => ({ ...value })),
    })),
    price:
      price === null
        ? null
        : { min: moneyBody(price.min, currency), max: moneyBody(price.max, currency) },
  };
}

/** The tags of the products a response shows. */
export function productTags(products: readonly { readonly id: string }[]): CacheTag[] {
  return products.map(({ id }) => cacheTags.product(id));
}
