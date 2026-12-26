// Products in the Admin API (API design §10.2; CAT-001 to CAT-003, CAT-006, CAT-009). The tenant
// interceptor admits the caller to the store, checks `products:read`, `products:write` or
// `products:delete` and opens the store's unit of work (P1.3.1, P1.4.2); `If-Match` arrives as
// `expectedVersion` (API design §6.2). Prices travel as `{ amount }` in minor units.
import { Controller, Inject } from '@nestjs/common';
import {
  createProduct,
  deleteProduct,
  duplicateProduct,
  getProduct,
  listProducts,
  type RouteInput,
  type RouteReplyBody,
  updateProduct,
  type UpdateProductRequest,
  type VariantInput,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, notFoundError, type Uuid } from '@sb/core';
import { z } from 'zod';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { versionConflict } from '../../../runtime/http/concurrency.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { CATALOG_USE_CASES } from '../catalog.tokens.ts';
import type { CatalogImage, VariantRecord } from '../application/ports.ts';
import type { ProductChanges, VariantChange } from '../application/product-state.ts';
import type { CatalogUseCases, ProductSummaryView, ProductView } from '../application/products.ts';

type ProductBody = RouteReplyBody<typeof getProduct, 200>;
type ProductSummaryBody = RouteReplyBody<typeof listProducts, 200>['data'][number];
type VariantBody = ProductBody['variants'][number];
type MediaBody = ProductBody['media'][number];

/** The positions a cursor carries, per sort field: the sort value, then the identifier. */
const POSITIONS = {
  updatedAt: z.tuple([z.iso.datetime(), z.uuid()]),
  createdAt: z.tuple([z.iso.datetime(), z.uuid()]),
  title: z.tuple([z.string(), z.uuid()]),
};

const ENTITY_NAMES = {
  product: 'Product',
  variant: 'Variant',
  media: 'Media',
  collection: 'Collection',
} as const;

/** The UUID of a TypeID the contract has checked; one of another kind is not found. */
function uuidOf(entity: keyof typeof ENTITY_NAMES, id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES[entity], id);
  if (!decoded.ok) throw new AppErrorException(notFoundError(ENTITY_NAMES[entity]));
  return decoded.value;
}

function amountOf(
  price: { readonly amount: number } | null | undefined,
): number | null | undefined {
  return price === undefined ? undefined : (price?.amount ?? null);
}

/** Only the fields given: an omitted field stays as it is. */
function defined<T extends object>(fields: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as {
    [K in keyof T]: Exclude<T[K], undefined>;
  };
}

function variantChange(input: z.output<typeof VariantInput>): VariantChange {
  return defined({
    id: input.id === undefined ? undefined : uuidOf('variant', input.id),
    optionValues: input.optionValues,
    sku: input.sku === '' ? null : input.sku,
    barcode: input.barcode === '' ? null : input.barcode,
    priceAmount: input.price?.amount,
    compareAtAmount: amountOf(input.compareAtPrice),
    costAmount: amountOf(input.cost),
    taxable: input.taxable,
    requiresShipping: input.requiresShipping,
    weightGrams: input.weightGrams,
    inventoryTracked: input.inventoryTracked,
    inventoryPolicy: input.inventoryPolicy,
    lowStockThreshold: input.lowStockThreshold,
    mediaId:
      input.mediaId === undefined || input.mediaId === null
        ? input.mediaId
        : uuidOf('media', input.mediaId),
  });
}

function productChanges(body: z.output<typeof UpdateProductRequest>): ProductChanges {
  return defined({
    title: body.title,
    handle: body.handle,
    descriptionHtml: body.descriptionHtml,
    status: body.status,
    publishAt: typeof body.publishAt === 'string' ? new Date(body.publishAt) : body.publishAt,
    vendor: body.vendor,
    productType: body.productType,
    tags: body.tags,
    seoTitle: body.seo?.title,
    seoDescription: body.seo?.description,
    templateSuffix: body.templateSuffix,
    options: body.options,
    variants: body.variants?.map(variantChange),
    mediaIds: body.media?.map((id) => uuidOf('media', id)),
  });
}

function priceBody(amount: number | null): { amount: number } | null {
  return amount === null ? null : { amount };
}

function variantBody(variant: VariantRecord): VariantBody {
  return {
    id: encodeTypeId(ID_PREFIXES.variant, variant.id),
    title: variant.title,
    optionValues: [...variant.optionValues],
    position: variant.position,
    sku: variant.sku,
    barcode: variant.barcode,
    price: { amount: variant.priceAmount },
    compareAtPrice: priceBody(variant.compareAtAmount),
    cost: priceBody(variant.costAmount),
    taxable: variant.taxable,
    requiresShipping: variant.requiresShipping,
    weightGrams: variant.weightGrams,
    inventoryTracked: variant.inventoryTracked,
    inventoryPolicy: variant.inventoryPolicy,
    lowStockThreshold: variant.lowStockThreshold,
    mediaId: variant.mediaId === null ? null : encodeTypeId(ID_PREFIXES.media, variant.mediaId),
  };
}

function mediaBody(image: CatalogImage, position: number): MediaBody {
  return {
    id: encodeTypeId(ID_PREFIXES.media, image.id),
    position,
    alt: image.alt,
    width: image.width,
    height: image.height,
    image:
      image.image === null
        ? null
        : {
            thumbnailUrl: image.image.thumbnailUrl,
            sizes: image.image.sizes.map((size) => ({ ...size })),
          },
  };
}

function fieldsBody(product: ProductView | ProductSummaryView) {
  return {
    id: encodeTypeId(ID_PREFIXES.product, product.id),
    title: product.title,
    handle: product.handle,
    descriptionHtml: product.descriptionHtml,
    status: product.status,
    vendor: product.vendor,
    productType: product.productType,
    tags: [...product.tags],
    seo: { title: product.seoTitle, description: product.seoDescription },
    templateSuffix: product.templateSuffix,
    publishedAt: product.publishedAt?.toISOString() ?? null,
    publishAt: product.publishAt?.toISOString() ?? null,
    options: product.options.map((option, index) => ({
      name: option.name,
      position: index + 1,
      values: [...option.values],
    })),
    createdAt: product.createdAt.toISOString(),
    updatedAt: product.updatedAt.toISOString(),
    version: product.version,
  };
}

function productBody(product: ProductView): ProductBody {
  return {
    ...fieldsBody(product),
    variants: product.variants.map(variantBody),
    media: product.images.map((image, index) => mediaBody(image, index + 1)),
  };
}

function summaryBody(product: ProductSummaryView): ProductSummaryBody {
  return {
    ...fieldsBody(product),
    variantCount: product.variantCount,
    priceRange: {
      min: { amount: product.minPriceAmount },
      max: { amount: product.maxPriceAmount },
    },
    featuredMedia: product.featuredImage === null ? null : mediaBody(product.featuredImage, 1),
    ...(product.variants === undefined ? {} : { variants: product.variants.map(variantBody) }),
    ...(product.images === undefined
      ? {}
      : { media: product.images.map((image, index) => mediaBody(image, index + 1)) }),
  };
}

@Controller()
export class ProductsController {
  readonly #useCases: CatalogUseCases;

  constructor(@Inject(CATALOG_USE_CASES) useCases: CatalogUseCases) {
    this.#useCases = useCases;
  }

  @Endpoint(listProducts)
  async listProducts(
    @ContractInput() { query }: RouteInput<typeof listProducts>,
  ): Promise<RouteReplyBody<typeof listProducts, 200>> {
    const { field, direction } = query.sort;
    const sortKey = `${field}:${direction}`;
    const after = orProblem(decodeCursor(query.cursor, sortKey, POSITIONS[field]));
    const products = await this.#useCases.listProducts.execute(
      {
        // One more than the page: it tells whether there is a next one.
        limit: query.limit + 1,
        sort: query.sort,
        after:
          after === null
            ? null
            : {
                value: field === 'title' ? after[0] : new Date(after[0]),
                // Verified boundary: the cursor's schema checked that the identifier is a UUID.
                id: after[1] as Uuid,
              },
        search: query.q ?? null,
        status: query.status ?? null,
        vendor: query.vendor ?? null,
        productType: query.productType ?? null,
        tag: query.tag ?? null,
        collectionId:
          query.collectionId === undefined ? null : uuidOf('collection', query.collectionId),
        stock: query.stock ?? null,
        ids: query.ids?.map((id) => uuidOf('product', id)),
      },
      { variants: query.expand.includes('variants'), media: query.expand.includes('media') },
    );
    const listed = pageOf(products, query.limit, sortKey, (item) => [
      field === 'title' ? item.title : item[field].toISOString(),
      item.id,
    ]);
    return { data: listed.data.map(summaryBody), page: listed.page };
  }

  @Endpoint(createProduct)
  async createProduct(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body }: RouteInput<typeof createProduct>,
  ): Promise<ProductBody> {
    const product = orProblem(
      await this.#useCases.createProduct.execute(store.storeId, {
        ...productChanges(body),
        title: body.title,
        status: body.status,
      }),
    );
    noteAudit({ title: product.title, handle: product.handle });
    return productBody(product);
  }

  @Endpoint(getProduct)
  async getProduct(
    @ContractInput() { params }: RouteInput<typeof getProduct>,
  ): Promise<ProductBody> {
    return productBody(
      orProblem(await this.#useCases.getProduct.execute(uuidOf('product', params.productId))),
    );
  }

  @Endpoint(updateProduct)
  async updateProduct(
    @ContractInput() { params, body, expectedVersion }: RouteInput<typeof updateProduct>,
  ): Promise<ProductBody> {
    const outcome = orProblem(
      await this.#useCases.updateProduct.execute(
        uuidOf('product', params.productId),
        expectedVersion,
        productChanges(body),
      ),
    );
    if (outcome.kind === 'conflict') versionConflict(productBody(outcome.current));
    noteAudit({ fields: Object.keys(body).sort().join(',') });
    return productBody(outcome.product);
  }

  @Endpoint(deleteProduct)
  async deleteProduct(
    @ContractInput() { params, expectedVersion }: RouteInput<typeof deleteProduct>,
  ): Promise<void> {
    const outcome = orProblem(
      await this.#useCases.deleteProduct.execute(
        uuidOf('product', params.productId),
        expectedVersion,
      ),
    );
    if (outcome.kind === 'conflict') versionConflict(productBody(outcome.current));
  }

  @Endpoint(duplicateProduct)
  async duplicateProduct(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, body }: RouteInput<typeof duplicateProduct>,
  ): Promise<ProductBody> {
    const product = orProblem(
      await this.#useCases.duplicateProduct.execute(
        store.storeId,
        uuidOf('product', params.productId),
        {
          ...(body.title === undefined ? {} : { title: body.title }),
          ...(body.handle === undefined ? {} : { handle: body.handle }),
          status: body.status,
        },
      ),
    );
    noteAudit({ title: product.title, handle: product.handle, from: params.productId });
    return productBody(product);
  }
}
