// The search document of a product (system architecture §11; P2.5.2): what storefront search and
// filtered collection pages need, built from the catalog, the stock and the media library. Field
// names are the index's own, in snake case; identifiers are UUIDs for the engine and TypeIDs for
// the clients that will read them.
import { encodeTypeId, ID_PREFIXES, optionFilterValue, type Uuid } from '@sb/core';

export interface ProductSource {
  readonly id: Uuid;
  readonly storeId: Uuid;
  readonly title: string;
  readonly handle: string;
  readonly status: 'draft' | 'active' | 'archived';
  readonly vendor: string | null;
  readonly productType: string | null;
  readonly tags: readonly string[];
  readonly options: readonly { readonly name: string; readonly values: readonly string[] }[];
  /** Live variants, with whether shoppers can buy each (inventory's rule). */
  readonly variants: readonly {
    readonly id: Uuid;
    readonly priceAmount: number;
    readonly forSale: boolean;
  }[];
  readonly collectionIds: readonly Uuid[];
  /** The product's first image, when it has one. */
  readonly image: {
    readonly id: Uuid;
    readonly url: string | null;
    readonly alt: string | null;
    readonly width: number | null;
    readonly height: number | null;
  } | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly publishedAt: Date | null;
}

export interface ProductDocument {
  /** The product's UUID: the index's primary key. */
  readonly id: string;
  readonly store_id: string;
  readonly product_id: string;
  readonly title: string;
  readonly handle: string;
  readonly status: ProductSource['status'];
  readonly vendor: string | null;
  readonly product_type: string | null;
  readonly tags: readonly string[];
  readonly options: readonly { readonly name: string; readonly values: readonly string[] }[];
  /** Every option value once, for search. */
  readonly option_values: readonly string[];
  /**
   * Every value of every option once, as `Name:Value` (`optionFilterValue`), for the `option`
   * filter and its facet: a value means little without its option, as `L` of a size.
   */
  readonly option_pairs: readonly string[];
  /** The lowest and highest price of its live variants, in minor units; null without variants. */
  readonly price_min: number | null;
  readonly price_max: number | null;
  /** Whether shoppers can buy some variant. */
  readonly available: boolean;
  readonly collection_ids: readonly string[];
  readonly image: {
    readonly media_id: string;
    readonly url: string | null;
    readonly alt: string | null;
    readonly width: number | null;
    readonly height: number | null;
  } | null;
  /** Milliseconds since the epoch, so that the engine can sort by them. */
  readonly created_at: number;
  readonly updated_at: number;
  readonly published_at: number | null;
}

export function buildProductDocument(source: ProductSource): ProductDocument {
  const prices = source.variants.map(({ priceAmount }) => priceAmount);
  const { image } = source;
  return {
    id: source.id,
    store_id: source.storeId,
    product_id: encodeTypeId(ID_PREFIXES.product, source.id),
    title: source.title,
    handle: source.handle,
    status: source.status,
    vendor: source.vendor,
    product_type: source.productType,
    tags: [...source.tags],
    options: source.options.map(({ name, values }) => ({ name, values: [...values] })),
    option_values: [...new Set(source.options.flatMap(({ values }) => values))],
    option_pairs: [
      ...new Set(
        source.options.flatMap(({ name, values }) =>
          values.map((value) => optionFilterValue(name, value)),
        ),
      ),
    ],
    price_min: prices.length === 0 ? null : Math.min(...prices),
    price_max: prices.length === 0 ? null : Math.max(...prices),
    available: source.variants.some(({ forSale }) => forSale),
    collection_ids: source.collectionIds.map((id) => encodeTypeId(ID_PREFIXES.collection, id)),
    image:
      image === null
        ? null
        : {
            media_id: encodeTypeId(ID_PREFIXES.media, image.id),
            url: image.url,
            alt: image.alt,
            width: image.width,
            height: image.height,
          },
    created_at: source.createdAt.getTime(),
    updated_at: source.updatedAt.getTime(),
    published_at: source.publishedAt?.getTime() ?? null,
  };
}
