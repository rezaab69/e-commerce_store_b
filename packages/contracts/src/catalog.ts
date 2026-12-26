// Products in the Admin API (API design §10.2; CAT-001 to CAT-003, CAT-006, CAT-009). A product is
// one versioned resource with its options, variants and media nested: a change to any of them is a
// `PATCH` of the product with its `If-Match`. Prices are integer minor units of the store's currency
// (`currencyCode` of the store); the catalog stores them and never computes with them.
import { z } from 'zod';

import { typeIdSchema } from './ids.ts';
import { expandParam, idsFilter, listOf, pageQuery, searchParam, sortParam } from './list.ts';
import { MediaId, MediaImage } from './media.ts';
import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';
import { TemplateSuffix } from './template-suffix.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Products'];

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const ProductId = typeIdSchema('product');
export const VariantId = typeIdSchema('variant');

export const PRODUCT_STATUSES = ['draft', 'active', 'archived'] as const;
export const INVENTORY_POLICIES = ['deny', 'continue'] as const;

export const PRODUCT_TITLE_MAX_LENGTH = 255;
export const PRODUCT_HANDLE_MAX_LENGTH = 255;
/** Characters of a description as sent, before it is sanitized. */
export const PRODUCT_DESCRIPTION_MAX_LENGTH = 65_536;
export const PRODUCT_TEXT_MAX_LENGTH = 255;
export const PRODUCT_TAGS_MAX = 250;
export const PRODUCT_SEO_DESCRIPTION_MAX_LENGTH = 512;
/** A product has at most three options (CAT-002). */
export const PRODUCT_OPTIONS_MAX = 3;
export const PRODUCT_OPTION_VALUES_MAX = 100;
/**
 * The most variants a request may carry. A store's products are held to a lower limit, 100 unless
 * the platform configured another (CAT-002): the API answers `too_big` at `variants` beyond it.
 */
export const PRODUCT_VARIANTS_CEILING = 1_000;
export const PRODUCT_MEDIA_MAX = 250;
/** The largest amount in minor units: 999,999,999,999 (almost ten billion in a two-decimal currency). */
export const AMOUNT_MAX = 999_999_999_999;
/** 100 tonnes. */
export const WEIGHT_GRAMS_MAX = 100_000_000;
export const LOW_STOCK_THRESHOLD_MAX = 1_000_000_000;

/**
 * A handle: lowercase letters and digits of any script, in words joined by single hyphens, so that
 * it reads well in a URL in every language (`linen-shirt`, `قميص-كتان`).
 */
export const HANDLE_PATTERN =
  /^[\p{Ll}\p{Lm}\p{Lo}\p{Mn}\p{Mc}\p{Nd}]+(?:-[\p{Ll}\p{Lm}\p{Lo}\p{Mn}\p{Mc}\p{Nd}]+)*$/u;

export const Handle = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(PRODUCT_HANDLE_MAX_LENGTH)
  .regex(HANDLE_PATTERN)
  .meta({
    description:
      'Lowercase letters and digits of any script, in words joined by single hyphens; sent in ' +
      'capitals, it is lowercased. Unique among the store’s products.',
  });

const ShortText = z.string().trim().max(PRODUCT_TEXT_MAX_LENGTH);

export const Price = z
  .object({ amount: z.int().min(0).max(AMOUNT_MAX) })
  .meta({ id: 'Price', description: 'An amount in minor units of the store’s currency.' });

export const ProductOption = z
  .object({
    name: z.string().trim().min(1).max(PRODUCT_TEXT_MAX_LENGTH),
    position: z.int().min(1).max(PRODUCT_OPTIONS_MAX),
    values: z.array(z.string()).min(1),
  })
  .meta({ id: 'ProductOption', description: 'An option and its values, in their order.' });

export const ProductOptionInput = z
  .object({
    name: z.string().trim().min(1).max(PRODUCT_TEXT_MAX_LENGTH),
    values: z
      .array(z.string().trim().min(1).max(PRODUCT_TEXT_MAX_LENGTH))
      .min(1)
      .max(PRODUCT_OPTION_VALUES_MAX)
      .meta({ description: 'In the order shoppers see them; unique, case aside.' }),
  })
  .meta({
    id: 'ProductOptionInput',
    description: 'Names are unique, case aside; the array’s order is the options’ order.',
  });

export const Variant = z
  .object({
    id: VariantId,
    title: z.string().meta({ description: 'The option values joined, or `Default`.' }),
    optionValues: z
      .array(z.string())
      .meta({ description: 'One value per option, in the options’ order; empty without options.' }),
    position: z.int().positive(),
    sku: z.string().nullable(),
    barcode: z.string().nullable(),
    price: Price,
    compareAtPrice: Price.nullable(),
    cost: Price.nullable(),
    taxable: z.boolean(),
    requiresShipping: z.boolean(),
    weightGrams: z.int().nonnegative().nullable(),
    inventoryTracked: z.boolean(),
    inventoryPolicy: z.enum(INVENTORY_POLICIES).meta({
      description: 'When a tracked variant is out of stock: `deny` stops selling, `continue` not.',
    }),
    lowStockThreshold: z.int().nonnegative().nullable(),
    mediaId: MediaId.nullable().meta({ description: 'The variant’s image, one of the product’s.' }),
  })
  .meta({ id: 'Variant', description: 'A purchasable combination of option values (CAT-002).' });

export const VariantInput = z
  .object({
    id: VariantId.optional().meta({
      description:
        'An existing variant of the product, kept with its identifier; omitted fields keep their ' +
        'values. Without one, a new variant.',
    }),
    optionValues: z
      .array(z.string().trim().min(1).max(PRODUCT_TEXT_MAX_LENGTH))
      .max(PRODUCT_OPTIONS_MAX)
      .optional()
      .meta({ description: 'One value of each option, in the options’ order; `[]` without.' }),
    sku: ShortText.nullable().optional(),
    barcode: ShortText.nullable().optional(),
    price: Price.optional().meta({
      description: 'A new variant without a price takes that of the product’s first variant, or 0.',
    }),
    compareAtPrice: Price.nullable().optional(),
    cost: Price.nullable().optional(),
    taxable: z.boolean().optional(),
    requiresShipping: z.boolean().optional(),
    weightGrams: z.int().min(0).max(WEIGHT_GRAMS_MAX).nullable().optional(),
    inventoryTracked: z.boolean().optional(),
    inventoryPolicy: z.enum(INVENTORY_POLICIES).optional(),
    lowStockThreshold: z.int().min(0).max(LOW_STOCK_THRESHOLD_MAX).nullable().optional(),
    mediaId: MediaId.nullable().optional(),
  })
  .meta({ id: 'VariantInput' });

export const ProductMedia = z
  .object({
    id: MediaId,
    position: z.int().positive(),
    alt: z.string().nullable(),
    width: z.int().positive().nullable(),
    height: z.int().positive().nullable(),
    image: MediaImage.nullable(),
  })
  .meta({ id: 'ProductMedia', description: 'An image of the product, in the product’s order.' });

const Seo = z
  .object({
    title: z.string().nullable(),
    description: z.string().nullable(),
  })
  .meta({ id: 'ProductSeo', description: 'What search engines show; `null` falls back.' });

const productFields = {
  id: ProductId,
  title: z.string(),
  handle: z.string(),
  descriptionHtml: z.string().meta({ description: 'Sanitized rich text (security §6.1).' }),
  status: z.enum(PRODUCT_STATUSES),
  vendor: z.string().nullable(),
  productType: z.string().nullable(),
  tags: z.array(z.string()),
  seo: Seo,
  templateSuffix: TemplateSuffix.nullable(),
  publishedAt: Timestamp.nullable().meta({ description: 'When it first became `active`.' }),
  publishAt: Timestamp.nullable().default(null).meta({
    description: 'When a draft becomes `active` by itself, within minutes (CAT-012).',
  }),
  options: z.array(ProductOption),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  version: z.int().positive(),
};

export const Product = z
  .object({
    ...productFields,
    variants: z.array(Variant).min(1),
    media: z.array(ProductMedia),
  })
  .meta({ id: 'Product', description: 'A product with its options, variants and media.' });

export const ProductSummary = z
  .object({
    ...productFields,
    variantCount: z.int().positive(),
    priceRange: z.object({ min: Price, max: Price }),
    featuredMedia: ProductMedia.nullable().meta({ description: 'The first image, if any.' }),
    variants: z.array(Variant).optional().meta({ description: 'With `expand=variants`.' }),
    media: z.array(ProductMedia).optional().meta({ description: 'With `expand=media`.' }),
  })
  .meta({ id: 'ProductSummary', description: 'A product as lists show it.' });

export const ProductList = listOf(ProductSummary).meta({ id: 'ProductList' });

const SeoInput = z
  .object({
    title: ShortText.nullable().optional(),
    description: z.string().trim().max(PRODUCT_SEO_DESCRIPTION_MAX_LENGTH).nullable().optional(),
  })
  .meta({ id: 'ProductSeoInput' });

const writableFields = {
  title: z.string().trim().min(1).max(PRODUCT_TITLE_MAX_LENGTH),
  handle: Handle,
  descriptionHtml: z
    .string()
    .max(PRODUCT_DESCRIPTION_MAX_LENGTH)
    .meta({ description: 'Rich text; sanitized when stored, so read it back.' }),
  status: z.enum(PRODUCT_STATUSES),
  publishAt: z.iso
    .datetime({ offset: true })
    .nullable()
    .meta({
      description:
        'When a draft becomes `active` by itself, in the future; `null` for not. Any other status ' +
        'clears it.',
    }),
  vendor: ShortText.nullable(),
  productType: ShortText.nullable(),
  tags: z
    .array(z.string().trim().min(1).max(PRODUCT_TEXT_MAX_LENGTH))
    .max(PRODUCT_TAGS_MAX)
    .meta({ description: 'Repeated tags, case aside, are kept once.' }),
  seo: SeoInput,
  templateSuffix: TemplateSuffix.nullable(),
  options: z.array(ProductOptionInput).max(PRODUCT_OPTIONS_MAX),
  variants: z
    .array(VariantInput)
    .min(1)
    .max(PRODUCT_VARIANTS_CEILING)
    .meta({
      description:
        'Every variant of the product, in order; each has one value of every option, and no ' +
        'two the same values. Omitted, the variants follow the options: every combination, ' +
        'keeping the existing variants that still fit.',
    }),
  media: z
    .array(MediaId)
    .max(PRODUCT_MEDIA_MAX)
    .meta({ description: 'Ready images of the media library, in order; the first is featured.' }),
};

export const CreateProductRequest = z
  .object({
    title: writableFields.title,
    handle: writableFields.handle.optional().meta({
      description: 'Made from the title when omitted, with a number added if it is taken.',
    }),
    descriptionHtml: writableFields.descriptionHtml.optional(),
    status: writableFields.status.default('draft'),
    publishAt: writableFields.publishAt.optional(),
    vendor: writableFields.vendor.optional(),
    productType: writableFields.productType.optional(),
    tags: writableFields.tags.optional(),
    seo: writableFields.seo.optional(),
    templateSuffix: writableFields.templateSuffix.optional(),
    options: writableFields.options.optional(),
    variants: writableFields.variants.optional(),
    media: writableFields.media.optional(),
  })
  .meta({ id: 'CreateProductRequest' });

export const UpdateProductRequest = z
  .object({
    title: writableFields.title.optional(),
    handle: writableFields.handle.optional(),
    descriptionHtml: writableFields.descriptionHtml.optional(),
    status: writableFields.status.optional(),
    publishAt: writableFields.publishAt.optional(),
    vendor: writableFields.vendor.optional(),
    productType: writableFields.productType.optional(),
    tags: writableFields.tags.optional(),
    seo: writableFields.seo.optional(),
    templateSuffix: writableFields.templateSuffix.optional(),
    options: writableFields.options.optional().meta({
      description: 'Replaces the options. Without `variants`, the variants follow them.',
    }),
    variants: writableFields.variants.optional().meta({
      description:
        'Replaces the variants: listed with their `id` they are kept, without one they are new, ' +
        'and those not listed are removed.',
    }),
    media: writableFields.media.optional().meta({ description: 'Replaces the media.' }),
  })
  .meta({
    id: 'UpdateProductRequest',
    description: 'Omitted fields stay as they are; `null` clears a field that may be empty.',
  });

export const DuplicateProductRequest = z
  .object({
    title: writableFields.title.optional().meta({ description: 'Default: the original’s.' }),
    handle: writableFields.handle.optional(),
    status: writableFields.status.default('draft'),
  })
  .meta({ id: 'DuplicateProductRequest' });

const storeParams = z.object({ storeId: StoreId });
const productParams = z.object({ storeId: StoreId, productId: ProductId });

const PRODUCTS_PATH = '/admin/v1/stores/{storeId}/products';
const ONE_PRODUCT_PATH = `${PRODUCTS_PATH}/{productId}` as const;

export const listProducts = defineRoute({
  operationId: 'listProducts',
  surface: 'admin',
  method: 'GET',
  path: PRODUCTS_PATH,
  summary: 'List products',
  description: 'Filters combine: a product is listed when it matches every one given (CAT-006).',
  tags,
  permission: 'products:read',
  params: storeParams,
  query: z.object({
    ...pageQuery,
    sort: sortParam(['updatedAt', 'createdAt', 'title'], '-updatedAt'),
    q: searchParam.meta({ description: 'Part of the title, or of a variant’s SKU.' }),
    status: z.enum(PRODUCT_STATUSES).optional(),
    vendor: ShortText.min(1).optional().meta({ description: 'Exactly this vendor, case aside.' }),
    productType: ShortText.min(1)
      .optional()
      .meta({ description: 'Exactly this product type, case aside.' }),
    tag: ShortText.min(1).optional().meta({ description: 'Products with this tag.' }),
    collectionId: typeIdSchema('collection')
      .optional()
      .meta({ description: 'Products of this collection.' }),
    stock: z
      .enum(['in_stock', 'out_of_stock'])
      .optional()
      .meta({
        description:
          '`in_stock`: some tracked variant has stock available over all locations; ' +
          '`out_of_stock`: it has tracked variants and none has. Untracked variants count for neither.',
      }),
    ids: idsFilter(ProductId),
    expand: expandParam(['variants', 'media']),
  }),
  responses: { 200: ProductList, 401: Problem, 403: Problem, 404: Problem, 422: Problem },
});

export const createProduct = defineRoute({
  operationId: 'createProduct',
  surface: 'admin',
  method: 'POST',
  path: PRODUCTS_PATH,
  summary: 'Create a product',
  description:
    'Without options the product has one default variant. A taken `handle` answers 409; the ' +
    'store’s product limit, 403 `plan_limit_exceeded`.',
  tags,
  permission: 'products:write',
  audit: 'product.created',
  params: storeParams,
  body: CreateProductRequest,
  responses: {
    201: Product,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    422: Problem,
  },
});

export const getProduct = defineRoute({
  operationId: 'getProduct',
  surface: 'admin',
  method: 'GET',
  path: ONE_PRODUCT_PATH,
  summary: 'Get a product',
  tags,
  permission: 'products:read',
  versioned: true,
  params: productParams,
  responses: { 200: Product, 401: Problem, 403: Problem, 404: Problem },
});

export const updateProduct = defineRoute({
  operationId: 'updateProduct',
  surface: 'admin',
  method: 'PATCH',
  path: ONE_PRODUCT_PATH,
  summary: 'Change a product',
  description:
    'Changes its fields, status, options, variants and media. Needs `If-Match`. A taken ' +
    '`handle` answers 409.',
  tags,
  permission: 'products:write',
  audit: 'product.updated',
  versioned: true,
  params: productParams,
  body: UpdateProductRequest,
  responses: {
    200: Product,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    412: versionConflictOf(Product),
    422: Problem,
  },
});

export const deleteProduct = defineRoute({
  operationId: 'deleteProduct',
  surface: 'admin',
  method: 'DELETE',
  path: ONE_PRODUCT_PATH,
  summary: 'Delete a product',
  description:
    'Needs `If-Match`. The product leaves the catalog and its handle is free again; orders keep ' +
    'referring to it. To take it off sale but keep it, archive it instead.',
  tags,
  permission: 'products:delete',
  audit: 'product.deleted',
  versioned: true,
  params: productParams,
  responses: {
    204: null,
    401: Problem,
    403: Problem,
    404: Problem,
    412: versionConflictOf(Product),
  },
});

export const duplicateProduct = defineRoute({
  operationId: 'duplicateProduct',
  surface: 'admin',
  method: 'POST',
  path: `${ONE_PRODUCT_PATH}/duplicate`,
  summary: 'Duplicate a product',
  description:
    'Copies the product with its options, variants and media into a new product, a draft ' +
    'unless `status` says otherwise (CAT-009). SKUs and barcodes are not copied: they name ' +
    'one item each.',
  tags,
  permission: 'products:write',
  audit: 'product.duplicated',
  params: productParams,
  body: DuplicateProductRequest,
  responses: {
    201: Product,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    422: Problem,
  },
});

export const CATALOG_ROUTES = Object.freeze([
  listProducts,
  createProduct,
  getProduct,
  updateProduct,
  deleteProduct,
  duplicateProduct,
] as const);
