// Publishable keys in the Admin API (API design §4, §10.2): what a headless storefront sends to say
// which store it reads. A key is safe to show in a browser: it gives the public Storefront API and
// nothing else, so the API shows it whenever it lists it. It can be limited to the origins of the
// merchant's own sites, and deleting it ends it.
import { z } from 'zod';

import { typeIdSchema } from './ids.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Publishable keys'];

export const PublishableKeyId = typeIdSchema('publishableKey');

const PUBLISHABLE_KEY_NAME_MAX = 100;
const PUBLISHABLE_KEY_ORIGINS_MAX = 20;
/** How many keys a store may have: one per storefront and environment, with room to rotate. */
export const PUBLISHABLE_KEYS_MAX = 20;

/** The value clients send in `X-Publishable-Key`. */
export const PUBLISHABLE_KEY_PATTERN = /^pk_[A-Za-z0-9_-]{32}$/;

const Origin = z
  .string()
  .trim()
  .toLowerCase()
  .max(260)
  .regex(/^https?:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[1-9][0-9]{0,4})?$/)
  .meta({
    description: 'A scheme, host and optional port, without a path.',
    examples: ['https://shop.example.com'],
  });

export const PublishableKey = z
  .object({
    id: PublishableKeyId,
    name: z.string(),
    key: z.string().meta({ description: 'Send it as `X-Publishable-Key`. It is not a secret.' }),
    allowedOrigins: z.array(z.string()).meta({
      description: 'The sites whose pages may use the key; empty for any.',
    }),
    createdAt: z.iso.datetime({ offset: false, precision: 3 }),
  })
  .meta({ id: 'PublishableKey' });

const PublishableKeyList = z
  .object({ data: z.array(PublishableKey) })
  .meta({ id: 'PublishableKeyList', description: 'Every key of the store, oldest first.' });

export const CreatePublishableKeyRequest = z
  .strictObject({
    name: z.string().trim().min(1).max(PUBLISHABLE_KEY_NAME_MAX),
    allowedOrigins: z.array(Origin).max(PUBLISHABLE_KEY_ORIGINS_MAX).default([]),
  })
  .meta({ id: 'CreatePublishableKeyRequest' });

const storeParams = z.object({ storeId: StoreId });
const KEYS_PATH = '/admin/v1/stores/{storeId}/publishable-keys';

export const listPublishableKeys = defineRoute({
  operationId: 'listPublishableKeys',
  surface: 'admin',
  method: 'GET',
  path: KEYS_PATH,
  summary: 'List publishable keys',
  tags,
  permission: 'settings:read',
  params: storeParams,
  responses: { 200: PublishableKeyList, 401: Problem, 403: Problem, 404: Problem },
});

export const createPublishableKey = defineRoute({
  operationId: 'createPublishableKey',
  surface: 'admin',
  method: 'POST',
  path: KEYS_PATH,
  summary: 'Create a publishable key',
  description: `A store has at most ${String(PUBLISHABLE_KEYS_MAX)}; one more answers 409.`,
  tags,
  permission: 'settings:write',
  audit: 'publishable_key.created',
  params: storeParams,
  body: CreatePublishableKeyRequest,
  responses: {
    201: PublishableKey,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    422: Problem,
  },
});

export const deletePublishableKey = defineRoute({
  operationId: 'deletePublishableKey',
  surface: 'admin',
  method: 'DELETE',
  path: `${KEYS_PATH}/{publishableKeyId}`,
  summary: 'Delete a publishable key',
  description: 'Storefronts that use it are refused from then on.',
  tags,
  permission: 'settings:write',
  audit: 'publishable_key.deleted',
  params: storeParams.extend({ publishableKeyId: PublishableKeyId }),
  responses: { 204: null, 401: Problem, 403: Problem, 404: Problem },
});

export const PUBLISHABLE_KEY_ROUTES = Object.freeze([
  listPublishableKeys,
  createPublishableKey,
  deletePublishableKey,
] as const);
