// Collections in the Admin API (API design §10.2; CAT-004, CAT-005). A collection is one versioned
// resource; a manual collection's products, in the merchant's order, are part of it and change
// with `PUT /products` and its `If-Match`. An automated collection's products follow its rules:
// the worker keeps them, within seconds of a product, stock or rule change.
import { z } from 'zod';

import { AMOUNT_MAX, Handle, PRODUCT_STATUSES, ProductId } from './catalog.ts';
import { typeIdSchema } from './ids.ts';
import { idsFilter, listOf, pageQuery, searchParam, sortParam } from './list.ts';
import { MediaId, MediaImage } from './media.ts';
import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';
import { TemplateSuffix } from './template-suffix.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Collections'];

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const CollectionId = typeIdSchema('collection');

export const COLLECTION_KINDS = ['manual', 'automated'] as const;
export const COLLECTION_RULES_MATCH = ['all', 'any'] as const;
export const COLLECTION_RULE_FIELDS = [
  'tag',
  'title',
  'vendor',
  'productType',
  'price',
  'stock',
] as const;
export const COLLECTION_RULE_RELATIONS = [
  'equals',
  'not_equals',
  'contains',
  'not_contains',
  'starts_with',
  'ends_with',
  'greater_than',
  'less_than',
] as const;
/** `manual` is the merchant's order, for manual collections only. */
export const COLLECTION_SORT_ORDERS = [
  'manual',
  'title_asc',
  'title_desc',
  'price_asc',
  'price_desc',
  'created_desc',
  'created_asc',
] as const;

export const COLLECTION_TITLE_MAX_LENGTH = 255;
export const COLLECTION_DESCRIPTION_MAX_LENGTH = 65_536;
export const COLLECTION_RULES_MAX = 60;
const COLLECTION_RULE_TEXT_MAX_LENGTH = 255;
const COLLECTION_SEO_DESCRIPTION_MAX_LENGTH = 512;
/** The most products a manual collection holds: `PUT /products` sends them all. */
export const COLLECTION_PRODUCTS_MAX = 5_000;
/** Stock compared by a rule: up to a billion either way, as inventory keeps it. */
const STOCK_BOUND = 1_000_000_000;

const RuleText = z.string().trim().min(1).max(COLLECTION_RULE_TEXT_MAX_LENGTH);

export const CollectionRule = z
  .discriminatedUnion('field', [
    z.strictObject({
      field: z.literal('tag'),
      relation: z.enum(['equals', 'not_equals']),
      value: RuleText,
    }),
    z.strictObject({
      field: z.enum(['title', 'vendor', 'productType']),
      relation: z.enum([
        'equals',
        'not_equals',
        'contains',
        'not_contains',
        'starts_with',
        'ends_with',
      ]),
      value: RuleText,
    }),
    z.strictObject({
      field: z.literal('price'),
      relation: z.enum(['equals', 'not_equals', 'greater_than', 'less_than']),
      value: z.int().min(0).max(AMOUNT_MAX).meta({ description: 'Minor units.' }),
    }),
    z.strictObject({
      field: z.literal('stock'),
      relation: z.enum(['equals', 'not_equals', 'greater_than', 'less_than']),
      value: z.int().min(-STOCK_BOUND).max(STOCK_BOUND),
    }),
  ])
  .meta({
    id: 'CollectionRule',
    description:
      'A condition on a product (CAT-005). Text and tags compare case aside; a product without ' +
      'a vendor or type has empty text. `price` and `stock` hold when some variant satisfies ' +
      'them; stock is what a tracked variant has available, and untracked variants have none.',
  });

export const CollectionImage = z
  .object({
    id: MediaId,
    alt: z.string().nullable(),
    width: z.int().positive().nullable(),
    height: z.int().positive().nullable(),
    image: MediaImage.nullable(),
  })
  .meta({ id: 'CollectionImage' });

const Seo = z
  .object({ title: z.string().nullable(), description: z.string().nullable() })
  .meta({ id: 'CollectionSeo', description: 'What search engines show; `null` falls back.' });

export const Collection = z
  .object({
    id: CollectionId,
    title: z.string(),
    handle: z.string(),
    descriptionHtml: z.string().meta({ description: 'Sanitized rich text (security §6.1).' }),
    kind: z.enum(COLLECTION_KINDS),
    rules: z.array(CollectionRule).meta({ description: 'Empty for a manual collection.' }),
    rulesMatch: z.enum(COLLECTION_RULES_MATCH),
    sortOrder: z.enum(COLLECTION_SORT_ORDERS),
    image: CollectionImage.nullable().meta({ description: '`null` also once it was deleted.' }),
    seo: Seo,
    templateSuffix: TemplateSuffix.nullable(),
    published: z.boolean(),
    publishedAt: Timestamp.nullable().meta({ description: 'When it was last published.' }),
    productsCount: z.int().nonnegative(),
    membershipPending: z.boolean().meta({
      description:
        'An automated collection whose products the worker has not yet matched to its current rules.',
    }),
    createdAt: Timestamp,
    updatedAt: Timestamp,
    version: z.int().positive(),
  })
  .meta({ id: 'Collection', description: 'A collection of products (CAT-004, CAT-005).' });

export const CollectionList = listOf(Collection).meta({ id: 'CollectionList' });

export const CollectionProduct = z
  .object({
    id: ProductId,
    title: z.string(),
    handle: z.string(),
    status: z.enum(PRODUCT_STATUSES),
    position: z
      .int()
      .positive()
      .nullable()
      .meta({ description: 'In a manual collection, the merchant’s order; otherwise `null`.' }),
  })
  .meta({ id: 'CollectionProduct' });

export const CollectionProductList = listOf(CollectionProduct).meta({
  id: 'CollectionProductList',
});

const writableFields = {
  title: z.string().trim().min(1).max(COLLECTION_TITLE_MAX_LENGTH),
  handle: Handle.meta({
    description:
      'Lowercase letters and digits of any script, in words joined by single hyphens. Unique ' +
      'among the store’s collections.',
  }),
  descriptionHtml: z
    .string()
    .max(COLLECTION_DESCRIPTION_MAX_LENGTH)
    .meta({ description: 'Rich text; sanitized when stored, so read it back.' }),
  rules: z.array(CollectionRule).max(COLLECTION_RULES_MAX),
  rulesMatch: z.enum(COLLECTION_RULES_MATCH),
  sortOrder: z.enum(COLLECTION_SORT_ORDERS),
  imageId: MediaId.nullable().meta({ description: 'A ready image of the media library.' }),
  seo: z
    .object({
      title: z.string().trim().max(COLLECTION_TITLE_MAX_LENGTH).nullable().optional(),
      description: z
        .string()
        .trim()
        .max(COLLECTION_SEO_DESCRIPTION_MAX_LENGTH)
        .nullable()
        .optional(),
    })
    .meta({ id: 'CollectionSeoInput' }),
  templateSuffix: TemplateSuffix.nullable(),
  published: z.boolean(),
};

export const CreateCollectionRequest = z
  .object({
    title: writableFields.title,
    handle: writableFields.handle.optional().meta({
      description: 'Made from the title when omitted, with a number added if it is taken.',
    }),
    descriptionHtml: writableFields.descriptionHtml.optional(),
    kind: z.enum(COLLECTION_KINDS).default('manual'),
    rules: writableFields.rules.optional().meta({
      description: 'At least one for an automated collection; none for a manual one.',
    }),
    rulesMatch: writableFields.rulesMatch.default('all'),
    sortOrder: writableFields.sortOrder.optional().meta({
      description:
        'Default: `manual` for a manual collection, `created_desc` for an automated one.',
    }),
    imageId: writableFields.imageId.optional(),
    seo: writableFields.seo.optional(),
    templateSuffix: writableFields.templateSuffix.optional(),
    published: writableFields.published.default(false),
  })
  .meta({ id: 'CreateCollectionRequest' });

export const UpdateCollectionRequest = z
  .object({
    title: writableFields.title.optional(),
    handle: writableFields.handle.optional(),
    descriptionHtml: writableFields.descriptionHtml.optional(),
    rules: writableFields.rules.optional().meta({
      description: 'Replaces the rules; the worker then matches the products again.',
    }),
    rulesMatch: writableFields.rulesMatch.optional(),
    sortOrder: writableFields.sortOrder.optional(),
    imageId: writableFields.imageId.optional(),
    seo: writableFields.seo.optional(),
    templateSuffix: writableFields.templateSuffix.optional(),
    published: writableFields.published.optional(),
  })
  .meta({
    id: 'UpdateCollectionRequest',
    description:
      'Omitted fields stay as they are; `null` clears a field that may be empty. The kind of a ' +
      'collection does not change.',
  });

export const SetCollectionProductsRequest = z
  .object({
    productIds: z.array(ProductId).max(COLLECTION_PRODUCTS_MAX).meta({
      description: 'Every product of the collection, in order, each once.',
    }),
  })
  .meta({ id: 'SetCollectionProductsRequest' });

const storeParams = z.object({ storeId: StoreId });
const collectionParams = z.object({ storeId: StoreId, collectionId: CollectionId });

const COLLECTIONS_PATH = '/admin/v1/stores/{storeId}/collections';
const ONE_COLLECTION_PATH = `${COLLECTIONS_PATH}/{collectionId}` as const;

export const listCollections = defineRoute({
  operationId: 'listCollections',
  surface: 'admin',
  method: 'GET',
  path: COLLECTIONS_PATH,
  summary: 'List collections',
  tags,
  permission: 'collections:read',
  params: storeParams,
  query: z.object({
    ...pageQuery,
    sort: sortParam(['updatedAt', 'createdAt', 'title'], '-updatedAt'),
    q: searchParam.meta({ description: 'Part of the title.' }),
    kind: z.enum(COLLECTION_KINDS).optional(),
    ids: idsFilter(CollectionId),
  }),
  responses: { 200: CollectionList, 401: Problem, 403: Problem, 404: Problem, 422: Problem },
});

export const createCollection = defineRoute({
  operationId: 'createCollection',
  surface: 'admin',
  method: 'POST',
  path: COLLECTIONS_PATH,
  summary: 'Create a collection',
  description:
    'A manual collection starts empty; an automated one is filled by the worker from its rules. ' +
    'A taken `handle` answers 409.',
  tags,
  permission: 'collections:write',
  audit: 'collection.created',
  params: storeParams,
  body: CreateCollectionRequest,
  responses: {
    201: Collection,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    422: Problem,
  },
});

export const getCollection = defineRoute({
  operationId: 'getCollection',
  surface: 'admin',
  method: 'GET',
  path: ONE_COLLECTION_PATH,
  summary: 'Get a collection',
  tags,
  permission: 'collections:read',
  versioned: true,
  params: collectionParams,
  responses: { 200: Collection, 401: Problem, 403: Problem, 404: Problem },
});

export const updateCollection = defineRoute({
  operationId: 'updateCollection',
  surface: 'admin',
  method: 'PATCH',
  path: ONE_COLLECTION_PATH,
  summary: 'Change a collection',
  description: 'Needs `If-Match`. A taken `handle` answers 409.',
  tags,
  permission: 'collections:write',
  audit: 'collection.updated',
  versioned: true,
  params: collectionParams,
  body: UpdateCollectionRequest,
  responses: {
    200: Collection,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    412: versionConflictOf(Collection),
    422: Problem,
  },
});

export const deleteCollection = defineRoute({
  operationId: 'deleteCollection',
  surface: 'admin',
  method: 'DELETE',
  path: ONE_COLLECTION_PATH,
  summary: 'Delete a collection',
  description: 'Needs `If-Match`. Its products stay in the catalog.',
  tags,
  permission: 'collections:delete',
  audit: 'collection.deleted',
  versioned: true,
  params: collectionParams,
  responses: {
    204: null,
    401: Problem,
    403: Problem,
    404: Problem,
    412: versionConflictOf(Collection),
  },
});

export const listCollectionProducts = defineRoute({
  operationId: 'listCollectionProducts',
  surface: 'admin',
  method: 'GET',
  path: `${ONE_COLLECTION_PATH}/products`,
  summary: 'List a collection’s products',
  description: 'In the collection’s sort order.',
  tags,
  permission: 'collections:read',
  params: collectionParams,
  query: z.object({ ...pageQuery }),
  responses: {
    200: CollectionProductList,
    401: Problem,
    403: Problem,
    404: Problem,
    422: Problem,
  },
});

export const setCollectionProducts = defineRoute({
  operationId: 'setCollectionProducts',
  surface: 'admin',
  method: 'PUT',
  path: `${ONE_COLLECTION_PATH}/products`,
  summary: 'Set a manual collection’s products',
  description:
    'Adds, removes and reorders in one change: the list replaces the products, in its order. ' +
    'Needs the collection’s `If-Match`. An automated collection answers 409: its rules choose.',
  tags,
  permission: 'collections:write',
  audit: 'collection.products_set',
  versioned: true,
  params: collectionParams,
  body: SetCollectionProductsRequest,
  responses: {
    200: Collection,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    412: versionConflictOf(Collection),
    422: Problem,
  },
});

/** The longest `rules` a preview takes, as JSON: about 30 rules of long text, or 60 short ones. */
export const COLLECTION_RULES_QUERY_MAX_LENGTH = 8_192;

export const CollectionRuleMatches = z
  .object({ count: z.int().nonnegative() })
  .meta({ id: 'CollectionRuleMatches' });

export const previewCollectionRules = defineRoute({
  operationId: 'previewCollectionRules',
  surface: 'admin',
  method: 'GET',
  path: `${COLLECTIONS_PATH}/rule-matches`,
  summary: 'Count the products rules match',
  description:
    'How many products, not deleted, the rules match now: the live count of the rule builder. ' +
    'Nothing is saved; a saved automated collection is matched the same way by the worker.',
  tags,
  permission: 'collections:read',
  params: storeParams,
  query: z.object({
    rules: z
      .string()
      .max(COLLECTION_RULES_QUERY_MAX_LENGTH)
      .transform((text, context) => {
        try {
          return JSON.parse(text) as unknown;
        } catch {
          context.addIssue({ code: 'custom', message: 'Not JSON' });
          return z.NEVER;
        }
      })
      .pipe(writableFields.rules)
      .meta({ description: 'The rules as a JSON array of `CollectionRule`, at most 60.' }),
    rulesMatch: writableFields.rulesMatch.default('all'),
  }),
  responses: { 200: CollectionRuleMatches, 401: Problem, 403: Problem, 404: Problem, 422: Problem },
});

export const COLLECTION_ROUTES = Object.freeze([
  listCollections,
  createCollection,
  getCollection,
  updateCollection,
  deleteCollection,
  listCollectionProducts,
  setCollectionProducts,
  previewCollectionRules,
] as const);
