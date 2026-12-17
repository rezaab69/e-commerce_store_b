// The Storefront API's bodies (API design §10.3), from what the catalog, the media library and
// inventory answer: money in the store's currency, identifiers as TypeIDs.
import {
  type CacheTag,
  cacheTags,
  type getStorefrontCollection,
  type getStorefrontProduct,
  type listStorefrontCollectionProducts,
  type RouteReplyBody,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant } from '@sb/core';

import type { ProductFacets } from '../../search/index.ts';
import type { CollectionCard, ProductCard, ProductPage } from '../application/storefront-reads.ts';
import { formerPrice, shownPrice } from '../domain/shown-price.ts';

type ProductBody = RouteReplyBody<typeof getStorefrontProduct, 200>;
type CollectionBody = RouteReplyBody<typeof getStorefrontCollection, 200>;
type CollectionProductsBody = RouteReplyBody<typeof listStorefrontCollectionProducts, 200>;
export type SummaryBody = CollectionProductsBody['data'][number];
type ImageBody = NonNullable<SummaryBody['featuredImage']>;
type MoneyBody = SummaryBody['price'];

type Image = NonNullable<ProductCard['image']>;

function moneyBody(amount: number, currency: string): MoneyBody {
  return { amount, currency };
}

function optionalMoney(amount: number | null, currency: string): MoneyBody | null {
  return amount === null ? null : moneyBody(amount, currency);
}

/** `null` for a file that is not an image ready to be shown. */
function imageBody(media: Image | null): ImageBody | null {
  const sizes = media?.image?.sizes ?? [];
  const widest = sizes.at(-1);
  if (media === null || widest === undefined) return null;
  if (media.width === null || media.height === null) return null;
  return {
    id: encodeTypeId(ID_PREFIXES.media, media.id),
    url: widest.url,
    width: media.width,
    height: media.height,
    alt: media.alt ?? '',
    focalPoint: media.focalPoint,
    sizes: sizes.map(({ width, url }) => ({ width, url })),
    placeholder: media.placeholderColor,
  };
}

/** The images that are ready to be shown, in the order given. */
export function imagesBody(media: readonly Image[]): ImageBody[] {
  return media.flatMap((image) => imageBody(image) ?? []);
}

export function summaryBody(card: ProductCard, currency: string): SummaryBody {
  const { product, forSale } = card;
  const price = shownPrice(product.variants);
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
    available: product.variants.some(({ id }) => forSale.get(id) === true),
  };
}

export function productBody(page: ProductPage, currency: string): ProductBody {
  const { product, images, forSale } = page;
  return {
    ...summaryBody({ product, image: images[0] ?? null, forSale }, currency),
    descriptionHtml: product.descriptionHtml,
    productType: product.productType,
    tags: [...product.tags],
    images: images.flatMap((image) => imageBody(image) ?? []),
    options: product.options.map(({ name, values }) => ({ name, values: [...values] })),
    variants: product.variants.map((variant) => ({
      id: encodeTypeId(ID_PREFIXES.variant, variant.id),
      title: variant.title,
      sku: variant.sku,
      options: [...variant.optionValues],
      price: moneyBody(variant.priceAmount, currency),
      compareAtPrice: optionalMoney(formerPrice(variant), currency),
      available: forSale.get(variant.id) === true,
      imageId: variant.mediaId === null ? null : encodeTypeId(ID_PREFIXES.media, variant.mediaId),
    })),
    seo: { title: product.seoTitle, description: product.seoDescription },
    publishedAt: product.publishedAt?.toISOString() ?? null,
    updatedAt: product.updatedAt.toISOString(),
  };
}

export function collectionBody({ collection, image }: CollectionCard): CollectionBody {
  return {
    id: encodeTypeId(ID_PREFIXES.collection, collection.id),
    handle: collection.handle,
    title: collection.title,
    descriptionHtml: collection.descriptionHtml,
    image: imageBody(image),
    seo: { title: collection.seoTitle, description: collection.seoDescription },
    updatedAt: collection.updatedAt.toISOString(),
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
