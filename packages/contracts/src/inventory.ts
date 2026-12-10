// Inventory in the Admin API (API design §10.2; commerce flows §6; INV-001 to INV-003): the store's
// locations, the stock of its variants, adjustments with a reason, and the history of every
// change. Whether a variant is tracked and what it does at zero stock belong to the variant
// (`inventoryTracked`, `inventoryPolicy`), changed with its product.
import { z } from 'zod';

import { INVENTORY_POLICIES, ProductId, VariantId } from './catalog.ts';
import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery } from './list.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Inventory'];

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const LocationId = typeIdSchema('location');

/** The largest stock a level holds, and the largest change one adjustment makes. */
export const INVENTORY_QUANTITY_MAX = 1_000_000_000;

/** The most variants one adjustment request changes, all or none. */
export const INVENTORY_ADJUSTMENT_CHANGES_MAX = 100;

export const INVENTORY_ADJUSTMENT_REASONS = [
  'correction',
  'received',
  'returned',
  'damaged',
  'theft_or_loss',
  'promotion',
  'other',
] as const;

export const INVENTORY_MOVEMENT_KINDS = [
  'adjustment',
  'sale',
  'fulfillment',
  'cancel',
  'restock',
] as const;

export const INVENTORY_ACTOR_TYPES = ['user', 'staff', 'app', 'system', 'shopper'] as const;

export const Location = z
  .object({
    id: LocationId,
    name: z.string(),
    isDefault: z.boolean(),
    isActive: z.boolean(),
    createdAt: Timestamp,
  })
  .meta({
    id: 'Location',
    description: 'Where stock is kept. Every store has a default location; more arrive in P9.',
  });

export const LocationList = listOf(Location).meta({ id: 'LocationList' });

export const InventoryLevel = z
  .object({
    variantId: VariantId,
    locationId: LocationId,
    onHand: z.int().meta({
      description: 'Physically in stock. Below zero only for a variant that keeps selling.',
    }),
    committed: z
      .int()
      .min(0)
      .meta({ description: 'Allocated to placed orders not yet fulfilled.' }),
    reserved: z.int().min(0).meta({ description: 'Held by open payment sessions.' }),
    available: z.int().meta({
      description: '`onHand − committed − reserved`: what shoppers can buy.',
    }),
    tracked: z.boolean().meta({ description: 'The variant’s `inventoryTracked`.' }),
    inventoryPolicy: z.enum(INVENTORY_POLICIES).meta({
      description:
        'The variant’s policy at zero stock: `deny` stops selling, `continue` keeps selling.',
    }),
    availableForSale: z.boolean().meta({
      description:
        'Whether shoppers can buy it here: untracked, `continue`, or something available.',
    }),
    updatedAt: Timestamp,
  })
  .meta({
    id: 'InventoryLevel',
    description:
      'The stock of a variant at a location (commerce flows §6.1). A variant that was never ' +
      'stocked there has a level of zero.',
  });

export const InventoryLevelListItem = InventoryLevel.extend({
  product: z.object({ id: ProductId, title: z.string() }),
  variant: z.object({
    title: z.string().meta({ description: 'The option values joined, or `Default`.' }),
    sku: z.string().nullable(),
  }),
}).meta({ id: 'InventoryLevelListItem', description: 'A level with the names of its variant.' });

export const InventoryLevelList = listOf(InventoryLevelListItem).meta({
  id: 'InventoryLevelList',
});

const Quantity = z.int().min(-INVENTORY_QUANTITY_MAX).max(INVENTORY_QUANTITY_MAX);

export const InventoryChange = z
  .union([
    z.strictObject({
      variantId: VariantId,
      delta: Quantity.refine((value) => value !== 0, { error: 'Must not be zero.' }).meta({
        description: 'Added to what is on hand; negative to remove.',
      }),
    }),
    z.strictObject({
      variantId: VariantId,
      onHand: z.int().min(0).max(INVENTORY_QUANTITY_MAX).meta({
        description: 'What is on hand after counting; the difference is recorded.',
      }),
    }),
  ])
  .meta({ id: 'InventoryChange' });

export const AdjustInventoryRequest = z
  .strictObject({
    locationId: LocationId.optional().meta({ description: 'The default location when omitted.' }),
    reason: z.enum(INVENTORY_ADJUSTMENT_REASONS),
    changes: z.array(InventoryChange).min(1).max(INVENTORY_ADJUSTMENT_CHANGES_MAX),
  })
  .meta({ id: 'AdjustInventoryRequest' });

export const InventoryAdjustment = z
  .object({ levels: z.array(InventoryLevel) })
  .meta({ id: 'InventoryAdjustment', description: 'The levels as changed, in request order.' });

export const InventoryMovement = z
  .object({
    variantId: VariantId,
    locationId: LocationId,
    kind: z.enum(INVENTORY_MOVEMENT_KINDS),
    onHandDelta: z.int(),
    committedDelta: z.int(),
    reason: z.enum(INVENTORY_ADJUSTMENT_REASONS).nullable(),
    reference: z.object({ type: z.string(), id: z.string() }).nullable().meta({
      description: 'What caused it, such as an order (from P4); null for an adjustment.',
    }),
    actor: z.object({
      type: z.enum(INVENTORY_ACTOR_TYPES),
      id: z.string().nullable().meta({ description: 'A TypeID; null for the system.' }),
    }),
    createdAt: Timestamp,
  })
  .meta({
    id: 'InventoryMovement',
    description: 'One change to stock: who, when, why and by how much (INV-003).',
  });

export const InventoryMovementList = listOf(InventoryMovement).meta({
  id: 'InventoryMovementList',
});

const storeParams = z.object({ storeId: StoreId });

export const listLocations = defineRoute({
  operationId: 'listLocations',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/locations',
  summary: 'List locations',
  description: 'The default location first, then the others by creation.',
  tags,
  permission: 'inventory:read',
  params: storeParams,
  query: z.object({ ...pageQuery }),
  responses: { 200: LocationList, 401: Problem, 403: Problem, 404: Problem, 422: Problem },
});

export const listInventoryLevels = defineRoute({
  operationId: 'listInventoryLevels',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/inventory/levels',
  summary: 'List stock levels',
  description:
    'The levels of the store’s variants at one location, in variant order. Filters combine.',
  tags,
  permission: 'inventory:read',
  params: storeParams,
  query: z.object({
    ...pageQuery,
    locationId: LocationId.optional().meta({ description: 'The default location when omitted.' }),
    productId: ProductId.optional().meta({ description: 'The variants of this product.' }),
    variantId: VariantId.optional().meta({ description: 'This variant only.' }),
  }),
  responses: { 200: InventoryLevelList, 401: Problem, 403: Problem, 404: Problem, 422: Problem },
});

export const adjustInventory = defineRoute({
  operationId: 'adjustInventory',
  surface: 'admin',
  method: 'POST',
  path: '/admin/v1/stores/{storeId}/inventory/adjustments',
  summary: 'Adjust stock',
  description:
    'Adds to or sets what is on hand for up to 100 variants at one location, all or none, each ' +
    'change recorded in the history with the reason. A variant that stops selling at zero ' +
    '(`deny`) cannot go below what is committed and reserved: 409 `insufficient_stock`, with ' +
    'the `variantId` and what is `available`. Variants that are not tracked, not found or listed ' +
    'twice answer 422 on their field.',
  tags,
  permission: 'inventory:write',
  audit: 'inventory.adjusted',
  params: storeParams,
  body: AdjustInventoryRequest,
  responses: {
    200: InventoryAdjustment,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    422: Problem,
  },
});

export const listInventoryMovements = defineRoute({
  operationId: 'listInventoryMovements',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/inventory/movements',
  summary: 'List stock history',
  description: 'Every change to stock, newest first (INV-003). Filters combine.',
  tags,
  permission: 'inventory:read',
  params: storeParams,
  query: z.object({
    ...pageQuery,
    locationId: LocationId.optional(),
    productId: ProductId.optional().meta({ description: 'The variants of this product.' }),
    variantId: VariantId.optional(),
  }),
  responses: {
    200: InventoryMovementList,
    401: Problem,
    403: Problem,
    404: Problem,
    422: Problem,
  },
});

export const INVENTORY_ROUTES = Object.freeze([
  listLocations,
  listInventoryLevels,
  adjustInventory,
  listInventoryMovements,
] as const);
