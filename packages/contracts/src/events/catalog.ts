// The event catalog (API design §11.2): the events emitted so far. Each event is added here, with
// its payload schema, by the work package that first emits it.
import { z } from 'zod';

import { PRODUCT_STATUSES } from '../catalog.ts';
import { typeIdSchema } from '../ids.ts';
import { STORE_STATUSES } from '../tenancy.ts';
import { defineEvent, type EventDefinition } from './envelope.ts';

/** A store was registered and provisioned (P1-WP2). */
export const storeCreated = defineEvent({
  type: 'store.created',
  version: 1,
  aggregate: 'store',
  data: z.object({
    storeId: typeIdSchema('store'),
    organizationId: typeIdSchema('organization'),
    handle: z.string(),
  }),
});

/** A lifecycle transition (system architecture §7.7). */
export const storeStatusChanged = defineEvent({
  type: 'store.status_changed',
  version: 1,
  aggregate: 'store',
  data: z.object({
    storeId: typeIdSchema('store'),
    from: z.enum(STORE_STATUSES),
    to: z.enum(STORE_STATUSES),
  }),
});

const PRODUCT_STATUS = z.enum(PRODUCT_STATUSES);

/** A product was created, also as a duplicate (P2-WP2). */
export const productCreated = defineEvent({
  type: 'product.created',
  version: 1,
  aggregate: 'product',
  data: z.object({
    productId: typeIdSchema('product'),
    handle: z.string(),
    status: PRODUCT_STATUS,
  }),
});

/**
 * A product, its options, variants or media changed (P2-WP2); also when an image it showed was
 * deleted from the media library. Consumers read the product for the rest.
 */
export const productUpdated = defineEvent({
  type: 'product.updated',
  version: 1,
  aggregate: 'product',
  data: z.object({
    productId: typeIdSchema('product'),
    handle: z.string(),
    status: PRODUCT_STATUS,
  }),
});

/** A product left the catalog (P2-WP2). */
export const productDeleted = defineEvent({
  type: 'product.deleted',
  version: 1,
  aggregate: 'product',
  data: z.object({ productId: typeIdSchema('product'), handle: z.string() }),
});

/**
 * A variant's stock at a location changed: on hand, committed or reserved (P2-WP3). One event per
 * level and change; consumers that need more read the level.
 */
export const inventoryLevelChanged = defineEvent({
  type: 'inventory.level_changed',
  version: 1,
  aggregate: 'variant',
  data: z.object({
    variantId: typeIdSchema('variant'),
    locationId: typeIdSchema('location'),
    onHand: z.int(),
    available: z.int(),
  }),
});

export const EVENT_CATALOG: readonly EventDefinition[] = Object.freeze([
  storeCreated,
  storeStatusChanged,
  productCreated,
  productUpdated,
  productDeleted,
  inventoryLevelChanged,
]);

/** The definition of `type` at `version`, if the catalog has it. */
export function eventDefinition(type: string, version: number): EventDefinition | undefined {
  return EVENT_CATALOG.find((event) => event.type === type && event.version === version);
}
