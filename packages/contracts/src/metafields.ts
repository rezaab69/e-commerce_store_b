// Custom data (P6-WP8; CAT-010; API design §10.2): fields a merchant defines for products, variants,
// collections, customers and orders, each with a type its values are held to. Those marked visible
// are in the Storefront API, where a theme's settings can show them.
import { z } from 'zod';

import { typeIdSchema } from './ids.ts';
import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const MetafieldDefinitionId = typeIdSchema('metafieldDefinition');

export const METAFIELD_OWNERS = ['product', 'variant', 'collection', 'customer', 'order'] as const;

/** Whose values shoppers can be shown. */
export const VISIBLE_METAFIELD_OWNERS = ['product', 'variant', 'collection'] as const;

export const METAFIELD_TYPES = [
  'text',
  'multiline_text',
  'rich_text',
  'number',
  'boolean',
  'date',
  'color',
  'url',
  'image',
] as const;

export type MetafieldType = (typeof METAFIELD_TYPES)[number];

/** Definitions of one kind of owner, at most. */
export const METAFIELD_DEFINITIONS_MAX = 50;
export const METAFIELD_NAME_MAX_LENGTH = 60;
export const METAFIELD_DESCRIPTION_MAX_LENGTH = 200;
export const METAFIELD_CHOICES_MAX = 100;
/** Of a value of each type of text, in characters. */
export const METAFIELD_TEXT_MAX_LENGTHS = {
  text: 500,
  multiline_text: 5_000,
  rich_text: 20_000,
  url: 2_048,
} as const;

/** Names a field in the API and in a theme's settings; it cannot change. */
export const METAFIELD_KEY_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;

export const MetafieldKey = z
  .string()
  .regex(METAFIELD_KEY_PATTERN, { error: 'Use small letters, digits and underscores.' })
  .meta({ id: 'MetafieldKey', examples: ['material'] });

const MetafieldRules = z
  .object({
    min: z.number().nullable().default(null),
    max: z.number().nullable().default(null),
    choices: z.array(z.string().trim().min(1).max(200)).max(METAFIELD_CHOICES_MAX).default([]),
  })
  .meta({
    id: 'MetafieldRules',
    description:
      '`min` and `max` of a `number`, or of the length of a text; `choices` of a `text`, one of ' +
      'which a value then is. A change does not touch values that are there.',
  });

const definitionFields = {
  name: z.string().trim().min(1).max(METAFIELD_NAME_MAX_LENGTH),
  description: z.string().trim().max(METAFIELD_DESCRIPTION_MAX_LENGTH).meta({
    description: 'Shown beside the field to staff.',
  }),
  rules: MetafieldRules,
  isVisible: z.boolean().meta({
    description:
      'Whether the values are in the Storefront API, for products, variants and collections. ' +
      'Anyone can then read them.',
  }),
};

export const MetafieldDefinition = z
  .object({
    id: MetafieldDefinitionId,
    ownerType: z.enum(METAFIELD_OWNERS),
    key: MetafieldKey,
    type: z.enum(METAFIELD_TYPES),
    ...definitionFields,
    version: z.int().positive(),
  })
  .meta({ id: 'MetafieldDefinition' });

const tags = ['Custom data'];
const storeParams = z.object({ storeId: StoreId });
const definitionParams = z.object({
  storeId: StoreId,
  metafieldDefinitionId: MetafieldDefinitionId,
});
const DEFINITIONS_PATH = '/admin/v1/stores/{storeId}/metafield-definitions';
const DEFINITION_PATH = `${DEFINITIONS_PATH}/{metafieldDefinitionId}`;
const refusals = { 401: Problem, 403: Problem, 404: Problem };

export const listMetafieldDefinitions = defineRoute({
  operationId: 'listMetafieldDefinitions',
  surface: 'admin',
  method: 'GET',
  path: DEFINITIONS_PATH,
  summary: 'List the fields of a store’s own',
  description: `All of them, by name: at most ${String(METAFIELD_DEFINITIONS_MAX)} for each kind of owner.`,
  tags,
  permission: 'store:read',
  params: storeParams,
  query: z.object({ ownerType: z.enum(METAFIELD_OWNERS).optional() }),
  responses: { 200: z.object({ data: z.array(MetafieldDefinition) }), ...refusals, 422: Problem },
});

export const createMetafieldDefinition = defineRoute({
  operationId: 'createMetafieldDefinition',
  surface: 'admin',
  method: 'POST',
  path: DEFINITIONS_PATH,
  summary: 'Define a field',
  description: '409 when another field of the same kind of owner has the key.',
  tags,
  permission: 'settings:write',
  audit: 'metafield_definition.created',
  params: storeParams,
  body: z
    .object({
      ownerType: z.enum(METAFIELD_OWNERS),
      key: MetafieldKey,
      type: z.enum(METAFIELD_TYPES),
      name: definitionFields.name,
      description: definitionFields.description.default(''),
      rules: definitionFields.rules.default({ min: null, max: null, choices: [] }),
      isVisible: definitionFields.isVisible.default(false),
    })
    .meta({ id: 'CreateMetafieldDefinitionBody' }),
  responses: { 201: MetafieldDefinition, ...refusals, 409: Problem, 422: Problem },
});

export const updateMetafieldDefinition = defineRoute({
  operationId: 'updateMetafieldDefinition',
  surface: 'admin',
  method: 'PATCH',
  path: DEFINITION_PATH,
  summary: 'Change a field',
  description: 'Its owner, key and type stay.',
  tags,
  permission: 'settings:write',
  audit: 'metafield_definition.updated',
  versioned: true,
  params: definitionParams,
  body: z.object(definitionFields).partial().meta({ id: 'UpdateMetafieldDefinitionBody' }),
  responses: {
    200: MetafieldDefinition,
    ...refusals,
    412: versionConflictOf(MetafieldDefinition),
    422: Problem,
  },
});

export const deleteMetafieldDefinition = defineRoute({
  operationId: 'deleteMetafieldDefinition',
  surface: 'admin',
  method: 'DELETE',
  path: DEFINITION_PATH,
  summary: 'Delete a field and all its values',
  tags,
  permission: 'settings:write',
  audit: 'metafield_definition.deleted',
  params: definitionParams,
  responses: { 204: null, ...refusals },
});

/** What a value is, by the type of its field: a string, a number or a yes or no. */
export const MetafieldValue = z
  .union([z.string().max(METAFIELD_TEXT_MAX_LENGTHS.rich_text), z.number(), z.boolean()])
  .meta({
    id: 'MetafieldValue',
    description:
      'A `number` is a number, a `boolean` true or false, and every other type a string: a `date` ' +
      'as `2026-12-24`, a `color` as `#rrggbb`, an `image` the identifier of a library image, ' +
      '`rich_text` as HTML, sanitized when stored.',
  });

const Metafields = z
  .object({
    data: z.array(z.object({ definition: MetafieldDefinition, value: MetafieldValue.nullable() })),
  })
  .meta({ id: 'Metafields', description: 'Every field of the kind of owner, by name.' });

const MetafieldChanges = z
  .object({
    values: z.record(MetafieldKey, MetafieldValue.nullable()).meta({
      description: 'By key. `null` clears a value; what is not named stays.',
    }),
  })
  .meta({ id: 'MetafieldChanges' });

const reading = (owner: string, path: string) =>
  ({
    surface: 'admin',
    method: 'GET',
    path: `/admin/v1/stores/{storeId}/${path}/metafields`,
    summary: `Get the custom data of ${owner}`,
    tags,
  }) as const;
/** `kind` names the change in the audit log, which is of one resource. */
const writing = <Kind extends string>(kind: Kind, owner: string, path: string) =>
  ({
    surface: 'admin',
    method: 'PUT',
    path: `/admin/v1/stores/{storeId}/${path}/metafields`,
    summary: `Change the custom data of ${owner}`,
    description:
      'All or nothing: a value its field does not take answers 422 at `values.<key>`, as does an ' +
      'unknown key.',
    tags,
    audit: `${kind}_metafields.updated` as const,
    body: MetafieldChanges,
  }) as const;
const read = { 200: Metafields, ...refusals };
const written = { ...read, 422: Problem };

const productParams = z.object({ storeId: StoreId, productId: typeIdSchema('product') });
const variantParams = z.object({ storeId: StoreId, variantId: typeIdSchema('variant') });
const collectionParams = z.object({ storeId: StoreId, collectionId: typeIdSchema('collection') });
const customerParams = z.object({ storeId: StoreId, customerId: typeIdSchema('customer') });
const orderParams = z.object({ storeId: StoreId, orderId: typeIdSchema('order') });

export const getProductMetafields = defineRoute({
  operationId: 'getProductMetafields',
  ...reading('a product', 'products/{productId}'),
  permission: 'products:read',
  params: productParams,
  responses: read,
});
export const updateProductMetafields = defineRoute({
  operationId: 'updateProductMetafields',
  ...writing('product', 'a product', 'products/{productId}'),
  permission: 'products:write',
  params: productParams,
  responses: written,
});
export const getVariantMetafields = defineRoute({
  operationId: 'getVariantMetafields',
  ...reading('a variant', 'variants/{variantId}'),
  permission: 'products:read',
  params: variantParams,
  responses: read,
});
export const updateVariantMetafields = defineRoute({
  operationId: 'updateVariantMetafields',
  ...writing('variant', 'a variant', 'variants/{variantId}'),
  permission: 'products:write',
  params: variantParams,
  responses: written,
});
export const getCollectionMetafields = defineRoute({
  operationId: 'getCollectionMetafields',
  ...reading('a collection', 'collections/{collectionId}'),
  permission: 'collections:read',
  params: collectionParams,
  responses: read,
});
export const updateCollectionMetafields = defineRoute({
  operationId: 'updateCollectionMetafields',
  ...writing('collection', 'a collection', 'collections/{collectionId}'),
  permission: 'collections:write',
  params: collectionParams,
  responses: written,
});
export const getCustomerMetafields = defineRoute({
  operationId: 'getCustomerMetafields',
  ...reading('a customer', 'customers/{customerId}'),
  permission: 'customers:read',
  params: customerParams,
  responses: read,
});
export const updateCustomerMetafields = defineRoute({
  operationId: 'updateCustomerMetafields',
  ...writing('customer', 'a customer', 'customers/{customerId}'),
  permission: 'customers:write',
  params: customerParams,
  responses: written,
});
export const getOrderMetafields = defineRoute({
  operationId: 'getOrderMetafields',
  ...reading('an order', 'orders/{orderId}'),
  permission: 'orders:read',
  params: orderParams,
  responses: read,
});
export const updateOrderMetafields = defineRoute({
  operationId: 'updateOrderMetafields',
  ...writing('order', 'an order', 'orders/{orderId}'),
  permission: 'orders:write',
  params: orderParams,
  responses: written,
});

export const METAFIELD_ROUTES = Object.freeze([
  listMetafieldDefinitions,
  createMetafieldDefinition,
  updateMetafieldDefinition,
  deleteMetafieldDefinition,
  getProductMetafields,
  updateProductMetafields,
  getVariantMetafields,
  updateVariantMetafields,
  getCollectionMetafields,
  updateCollectionMetafields,
  getCustomerMetafields,
  updateCustomerMetafields,
  getOrderMetafields,
  updateOrderMetafields,
] as const);
