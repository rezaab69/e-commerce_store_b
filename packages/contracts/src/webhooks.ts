// Webhooks in the Admin API (API design §11.3; API-005): the store's own programs are told of events
// at an address of theirs. A subscription has an address, the topics it wants and a secret that signs
// every delivery; what was sent, and what the address answered, is in the delivery log, from which
// any delivery can be sent again. The payload is the event's envelope (`eventEnvelopeSchema`).
import { z } from 'zod';

import type { EventDefinition } from './events/envelope.ts';
import {
  articleChanged,
  blogChanged,
  checkoutAbandoned,
  collectionCreated,
  collectionDeleted,
  collectionUpdated,
  customerCreated,
  customerUpdated,
  fulfillmentUpdated,
  inventoryLevelChanged,
  menuCreated,
  menuDeleted,
  menuUpdated,
  orderCancelled,
  orderFulfilled,
  orderPaid,
  orderPlaced,
  orderRefunded,
  orderUpdated,
  pageCreated,
  pageDeleted,
  pageUpdated,
  productCreated,
  productDeleted,
  productUpdated,
  reviewChanged,
  storeUpdated,
  themePublished,
} from './events/catalog.ts';
import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery } from './list.ts';
import type { ApiTokenPermission } from './permissions.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Webhooks'];

const WebhookId = typeIdSchema('webhook');
const WebhookDeliveryId = typeIdSchema('webhookDelivery');

/** An event programs outside may hear of, and what a program must be allowed to read for it. */
export interface WebhookTopic {
  readonly event: EventDefinition;
  readonly permission: ApiTokenPermission;
}

/**
 * The topic catalog, in the order the admin shows it. The other events are between the platform's
 * own parts, and nobody outside may build on them. A topic is the event's type; a new version of an
 * event is announced as any other change of the API.
 */
export const WEBHOOK_TOPICS: readonly WebhookTopic[] = Object.freeze([
  { event: orderPlaced, permission: 'orders:read' },
  { event: orderPaid, permission: 'orders:read' },
  { event: orderUpdated, permission: 'orders:read' },
  { event: orderCancelled, permission: 'orders:read' },
  { event: orderFulfilled, permission: 'orders:read' },
  { event: fulfillmentUpdated, permission: 'orders:read' },
  { event: orderRefunded, permission: 'orders:read' },
  { event: checkoutAbandoned, permission: 'orders:read' },
  { event: productCreated, permission: 'products:read' },
  { event: productUpdated, permission: 'products:read' },
  { event: productDeleted, permission: 'products:read' },
  { event: reviewChanged, permission: 'products:read' },
  { event: collectionCreated, permission: 'collections:read' },
  { event: collectionUpdated, permission: 'collections:read' },
  { event: collectionDeleted, permission: 'collections:read' },
  { event: inventoryLevelChanged, permission: 'inventory:read' },
  { event: customerCreated, permission: 'customers:read' },
  { event: customerUpdated, permission: 'customers:read' },
  { event: pageCreated, permission: 'content:read' },
  { event: pageUpdated, permission: 'content:read' },
  { event: pageDeleted, permission: 'content:read' },
  { event: blogChanged, permission: 'content:read' },
  { event: articleChanged, permission: 'content:read' },
  { event: menuCreated, permission: 'content:read' },
  { event: menuUpdated, permission: 'content:read' },
  { event: menuDeleted, permission: 'content:read' },
  { event: themePublished, permission: 'themes:read' },
  { event: storeUpdated, permission: 'store:read' },
]);

export const WEBHOOK_TOPIC_NAMES: readonly string[] = WEBHOOK_TOPICS.map(({ event }) => event.type);

const TOPIC_NAMES: ReadonlySet<string> = new Set(WEBHOOK_TOPIC_NAMES);

/** The topic of a delivery that only tries the address out. No subscription asks for it. */
export const WEBHOOK_TEST_TOPIC = 'webhook.test';

/** How many subscriptions a store may have. */
export const WEBHOOKS_MAX = 20;
export const WEBHOOK_NAME_MAX = 100;
const WEBHOOK_URL_MAX = 2_000;

/** What signs deliveries: `whsec_` and 32 random bytes. */
export const WEBHOOK_SECRET_PATTERN = /^whsec_[A-Za-z0-9_-]{43}$/;

/** How long an address has to answer. */
export const WEBHOOK_TIMEOUT_SECONDS = 10;
/** For how long a delivery that failed is tried again. */
export const WEBHOOK_RETRY_HOURS = 48;
/** An address that only fails for this long is told nothing more. */
export const WEBHOOK_FAILING_DAYS = 7;
/** How long the delivery log goes back. */
export const WEBHOOK_LOG_DAYS = 30;
/** How old a signature may be when it arrives: an older one is somebody repeating a delivery. */
export const WEBHOOK_TOLERANCE_SECONDS = 300;

/** The headers of a delivery. */
export const WEBHOOK_HEADERS = Object.freeze({
  topic: 'SB-Topic',
  event: 'SB-Event-Id',
  store: 'SB-Store-Id',
  signature: 'SB-Signature',
});

/**
 * `queued`: it will be sent, or sent again. `delivered`: the address answered 2xx. `failed`: it was
 * tried for as long as it is tried. `cancelled`: the subscription ended or was switched off first.
 */
export const WEBHOOK_DELIVERY_STATUSES = ['queued', 'delivered', 'failed', 'cancelled'] as const;

/** Why an attempt failed. `refused`: the address is none a delivery may go to. */
export const WEBHOOK_FAILURES = ['status', 'timeout', 'unresolved', 'refused', 'network'] as const;

const Moment = z.iso.datetime({ offset: false, precision: 3 });

const Name = z.string().trim().min(1).max(WEBHOOK_NAME_MAX);

const Address = z
  .url({ protocol: /^https$/, hostname: z.regexes.domain })
  .max(WEBHOOK_URL_MAX)
  .meta({
    description:
      'A public `https` address on the standard port, without credentials. A private address is refused.',
    examples: ['https://erp.example.com/hooks/store'],
  });

const Topic = z
  .string()
  .refine((name) => TOPIC_NAMES.has(name), 'No such topic')
  .meta({ enum: [...WEBHOOK_TOPIC_NAMES] });

const Topics = z
  .array(Topic)
  .min(1)
  .max(WEBHOOK_TOPICS.length)
  .meta({ description: 'The events to hear of; only those whose data the caller may read.' });

const Webhook = z
  .object({
    id: WebhookId,
    name: z.string(),
    url: z.string(),
    topics: z.array(z.string()),
    enabled: z.boolean(),
    disabledReason: z
      .enum(['switched_off', 'failing'])
      .nullable()
      .meta({
        description: `\`failing\`: every delivery failed for ${String(WEBHOOK_FAILING_DAYS)} days.`,
      }),
    failingSince: Moment.nullable().meta({
      description: 'Since when every delivery has failed; null while the address answers.',
    }),
    lastDeliveredAt: Moment.nullable(),
    createdAt: Moment,
  })
  .meta({ id: 'Webhook' });

const WebhookList = z
  .object({ data: z.array(Webhook) })
  .meta({ id: 'WebhookList', description: 'Oldest first.' });

const WebhookWithSecret = z
  .object({
    webhook: Webhook,
    secret: z.string().meta({
      description: 'Checks the signature of each delivery. It is answered this once.',
    }),
  })
  .meta({ id: 'WebhookWithSecret' });

export const CreateWebhookRequest = z
  .strictObject({ name: Name, url: Address, topics: Topics })
  .meta({ id: 'CreateWebhookRequest' });

export const UpdateWebhookRequest = z
  .strictObject({
    name: Name.optional(),
    url: Address.optional(),
    topics: Topics.optional(),
    enabled: z.boolean().optional().meta({
      description: 'Switching off cancels what waits to be sent; nothing is kept for later.',
    }),
  })
  .meta({ id: 'UpdateWebhookRequest', description: 'What is left out stays as it is.' });

const WebhookDelivery = z
  .object({
    id: WebhookDeliveryId,
    eventId: z.string().meta({ description: 'The same for every attempt and every replay.' }),
    topic: z.string(),
    status: z.enum(WEBHOOK_DELIVERY_STATUSES),
    attempts: z.int(),
    responseStatus: z.int().nullable().meta({ description: 'Of the last attempt.' }),
    failure: z.enum(WEBHOOK_FAILURES).nullable().meta({ description: 'Of the last attempt.' }),
    durationMs: z.int().nullable().meta({ description: 'Of the last attempt.' }),
    replayOf: WebhookDeliveryId.nullable(),
    createdAt: Moment,
    lastAttemptAt: Moment.nullable(),
    nextAttemptAt: Moment.nullable(),
  })
  .meta({ id: 'WebhookDelivery' });

const WebhookDeliveryDetail = WebhookDelivery.extend({
  payload: z.string().meta({ description: 'The body as it is sent, to the byte.' }),
}).meta({ id: 'WebhookDeliveryDetail' });

const storeParams = z.object({ storeId: StoreId });
const webhookParams = storeParams.extend({ webhookId: WebhookId });
const deliveryParams = webhookParams.extend({ webhookDeliveryId: WebhookDeliveryId });
const WEBHOOKS_PATH = '/admin/v1/stores/{storeId}/webhooks';
const ONE_WEBHOOK_PATH = `${WEBHOOKS_PATH}/{webhookId}` as const;
const DELIVERIES_PATH = `${ONE_WEBHOOK_PATH}/deliveries` as const;
const ONE_DELIVERY_PATH = `${DELIVERIES_PATH}/{webhookDeliveryId}` as const;
const refusals = { 401: Problem, 403: Problem, 404: Problem };

export const listWebhooks = defineRoute({
  operationId: 'listWebhooks',
  surface: 'admin',
  method: 'GET',
  path: WEBHOOKS_PATH,
  summary: 'List webhooks',
  tags,
  permission: 'apps:manage',
  params: storeParams,
  responses: { 200: WebhookList, ...refusals },
});

export const createWebhook = defineRoute({
  operationId: 'createWebhook',
  surface: 'admin',
  method: 'POST',
  path: WEBHOOKS_PATH,
  summary: 'Create a webhook',
  description:
    `A store has at most ${String(WEBHOOKS_MAX)}; one more answers 409. The plan has to include ` +
    '`api.access`.',
  tags,
  permission: 'apps:manage',
  audit: 'webhook.created',
  stepUp: true,
  idempotency: 'never',
  params: storeParams,
  body: CreateWebhookRequest,
  responses: { 201: WebhookWithSecret, ...refusals, 409: Problem, 422: Problem },
});

export const updateWebhook = defineRoute({
  operationId: 'updateWebhook',
  surface: 'admin',
  method: 'PATCH',
  path: ONE_WEBHOOK_PATH,
  summary: 'Change a webhook, or switch it on or off',
  tags,
  permission: 'apps:manage',
  audit: 'webhook.updated',
  stepUp: true,
  params: webhookParams,
  body: UpdateWebhookRequest,
  responses: { 200: Webhook, ...refusals, 422: Problem },
});

export const rotateWebhookSecret = defineRoute({
  operationId: 'rotateWebhookSecret',
  surface: 'admin',
  method: 'POST',
  path: `${ONE_WEBHOOK_PATH}/rotate-secret`,
  summary: 'Give a webhook a new secret',
  description:
    'For a day every delivery is signed with both secrets, so that the receiver can be changed ' +
    'without losing one.',
  tags,
  permission: 'apps:manage',
  audit: 'webhook.secret_rotated',
  stepUp: true,
  idempotency: 'never',
  params: webhookParams,
  responses: { 200: WebhookWithSecret, ...refusals },
});

export const deleteWebhook = defineRoute({
  operationId: 'deleteWebhook',
  surface: 'admin',
  method: 'DELETE',
  path: ONE_WEBHOOK_PATH,
  summary: 'Delete a webhook',
  description: 'Its log goes with it, and what waits to be sent is not sent.',
  tags,
  permission: 'apps:manage',
  audit: 'webhook.deleted',
  worksWhile: 'closed',
  params: webhookParams,
  responses: { 204: null, ...refusals },
});

export const testWebhook = defineRoute({
  operationId: 'testWebhook',
  surface: 'admin',
  method: 'POST',
  path: `${ONE_WEBHOOK_PATH}/test`,
  summary: 'Send a test delivery',
  description: `Its topic is \`${WEBHOOK_TEST_TOPIC}\`. A webhook that is switched off answers 409.`,
  tags,
  permission: 'apps:manage',
  audit: 'webhook.tested',
  params: webhookParams,
  responses: { 202: WebhookDelivery, ...refusals, 409: Problem },
});

export const listWebhookDeliveries = defineRoute({
  operationId: 'listWebhookDeliveries',
  surface: 'admin',
  method: 'GET',
  path: DELIVERIES_PATH,
  summary: 'List the deliveries of a webhook',
  description: `Newest first; kept for ${String(WEBHOOK_LOG_DAYS)} days.`,
  tags,
  permission: 'apps:manage',
  params: webhookParams,
  query: z.object({ ...pageQuery, status: z.enum(WEBHOOK_DELIVERY_STATUSES).optional() }),
  responses: { 200: listOf(WebhookDelivery), ...refusals, 422: Problem },
});

export const getWebhookDelivery = defineRoute({
  operationId: 'getWebhookDelivery',
  surface: 'admin',
  method: 'GET',
  path: ONE_DELIVERY_PATH,
  summary: 'Get a delivery with its payload',
  description: 'The caller has to be allowed to read what the topic is about.',
  tags,
  permission: 'apps:manage',
  params: deliveryParams,
  responses: { 200: WebhookDeliveryDetail, ...refusals },
});

export const replayWebhookDelivery = defineRoute({
  operationId: 'replayWebhookDelivery',
  surface: 'admin',
  method: 'POST',
  path: `${ONE_DELIVERY_PATH}/replay`,
  summary: 'Send a delivery again',
  description:
    'A new delivery of the same event, with the same identifier and body, to the address the ' +
    'webhook has now. A webhook that is switched off answers 409.',
  tags,
  permission: 'apps:manage',
  audit: 'webhook.delivery_replayed',
  params: deliveryParams,
  responses: { 202: WebhookDelivery, ...refusals, 409: Problem },
});

export const WEBHOOK_ROUTES = Object.freeze([
  listWebhooks,
  createWebhook,
  updateWebhook,
  rotateWebhookSecret,
  deleteWebhook,
  testWebhook,
  listWebhookDeliveries,
  getWebhookDelivery,
  replayWebhookDelivery,
] as const);
