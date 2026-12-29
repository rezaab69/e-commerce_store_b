// The event catalog (API design §11.2): the events emitted so far. Each event is added here, with
// its payload schema, by the work package that first emits it.
import { z } from 'zod';

import { PRODUCT_STATUSES } from '../catalog.ts';
import { COLLECTION_KINDS } from '../collections.ts';
import { typeIdSchema } from '../ids.ts';
import { PolicyTypeName } from '../policies.ts';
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

/**
 * What shoppers see of a store changed (P3-WP9): its name, time zone or language, in the store's
 * profile or its general settings. Consumers read the store for the rest.
 */
export const storeUpdated = defineEvent({
  type: 'store.updated',
  version: 1,
  aggregate: 'store',
  data: z.object({ storeId: typeIdSchema('store') }),
});

/**
 * A store has another plan, or its subscription another state (P7-WP2): what it may do, and whether
 * its storefront shows the platform's badge, follow from it.
 */
export const subscriptionChanged = defineEvent({
  type: 'subscription.changed',
  version: 1,
  aggregate: 'subscription',
  data: z.object({
    storeId: typeIdSchema('store'),
    plan: z.string(),
    status: z.enum(['trialing', 'active', 'past_due', 'canceled']),
  }),
});

/** Somebody should be told what happens to the store unless it is paid for (P7-WP3; BIL-005). */
const SUBSCRIPTION_REMINDERS = [
  'trial_ending',
  'renewal_ready',
  'renewal_due',
  'overdue',
  'last_warning',
  'stopped',
] as const;

export const subscriptionReminderDue = defineEvent({
  type: 'subscription.reminder_due',
  version: 1,
  aggregate: 'subscription',
  data: z.object({
    storeId: typeIdSchema('store'),
    kind: z.enum(SUBSCRIPTION_REMINDERS),
    /** The plan's name. */
    plan: z.string(),
    /** When the trial, the period or the grace period ends, or ended. */
    date: z.iso.datetime(),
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

const collectionData = z.object({
  collectionId: typeIdSchema('collection'),
  handle: z.string(),
  kind: z.enum(COLLECTION_KINDS),
});

/** A collection was created (P2-WP4). */
export const collectionCreated = defineEvent({
  type: 'collection.created',
  version: 1,
  aggregate: 'collection',
  data: collectionData,
});

/**
 * A collection or its products changed (P2-WP4): the merchant's change, or the worker's matching
 * of an automated collection's products. Consumers read the collection for the rest.
 */
export const collectionUpdated = defineEvent({
  type: 'collection.updated',
  version: 1,
  aggregate: 'collection',
  data: collectionData,
});

/** A collection was deleted (P2-WP4); its products stay. */
export const collectionDeleted = defineEvent({
  type: 'collection.deleted',
  version: 1,
  aggregate: 'collection',
  data: collectionData,
});

/**
 * A theme instance became, or replaced, what shoppers see (P3-WP2; storefront §12.4): a draft was
 * published in place of the store's theme, or the published theme's working copy was published.
 */
export const themePublished = defineEvent({
  type: 'theme.published',
  version: 1,
  aggregate: 'themeInstance',
  data: z.object({
    themeInstanceId: typeIdSchema('themeInstance'),
    themeId: typeIdSchema('theme'),
    major: z.int().min(0),
    /** The instance published before, when a draft replaced it; null when its copy was published. */
    previousThemeInstanceId: typeIdSchema('themeInstance').nullable(),
  }),
});

/** A policy was written, changed or taken down (P4-WP11); consumers read it for its text. */
export const policyUpdated = defineEvent({
  type: 'policy.updated',
  version: 1,
  aggregate: 'policy',
  data: z.object({ policyId: typeIdSchema('policy'), policyType: PolicyTypeName }),
});

const menuData = z.object({ menuId: typeIdSchema('menu'), handle: z.string() });

/** A menu was created (P3-WP6). */
export const menuCreated = defineEvent({
  type: 'menu.created',
  version: 1,
  aggregate: 'menu',
  data: menuData,
});

/** A menu's title, handle or items changed (P3-WP6); consumers read the menu for the rest. */
export const menuUpdated = defineEvent({
  type: 'menu.updated',
  version: 1,
  aggregate: 'menu',
  data: menuData,
});

/** A menu was deleted (P3-WP6). */
export const menuDeleted = defineEvent({
  type: 'menu.deleted',
  version: 1,
  aggregate: 'menu',
  data: menuData,
});

const pageData = z.object({ pageId: typeIdSchema('page'), handle: z.string() });

/** A page was created (P5-WP6). */
export const pageCreated = defineEvent({
  type: 'page.created',
  version: 1,
  aggregate: 'page',
  data: pageData,
});

/** A page's text, address or visibility changed (P5-WP6); consumers read it for the rest. */
export const pageUpdated = defineEvent({
  type: 'page.updated',
  version: 1,
  aggregate: 'page',
  data: pageData,
});

/** A page was deleted (P5-WP6). */
export const pageDeleted = defineEvent({
  type: 'page.deleted',
  version: 1,
  aggregate: 'page',
  data: pageData,
});

/** A blog was created, changed or deleted, its articles with it (P5-WP6). */
export const blogChanged = defineEvent({
  type: 'blog.changed',
  version: 1,
  aggregate: 'blog',
  data: z.object({ blogId: typeIdSchema('blog'), handle: z.string() }),
});

/** An article was created, changed or deleted (P5-WP6). */
export const articleChanged = defineEvent({
  type: 'article.changed',
  version: 1,
  aggregate: 'article',
  data: z.object({
    articleId: typeIdSchema('article'),
    blogId: typeIdSchema('blog'),
    handle: z.string(),
  }),
});

const domainData = z.object({ domainId: typeIdSchema('domain'), hostname: z.string() });

/** A store's own domain was proven to be its merchant's (P5-WP7). */
export const domainVerified = defineEvent({
  type: 'domain.verified',
  version: 1,
  aggregate: 'domain',
  data: domainData,
});

/** A verified domain serves the store no longer: removed, or its proof is gone (P5-WP7). */
export const domainRemoved = defineEvent({
  type: 'domain.removed',
  version: 1,
  aggregate: 'domain',
  data: domainData,
});

/** The store is served at another of its hostnames from now on (P5-WP7). */
export const domainPrimaryChanged = defineEvent({
  type: 'domain.primary_changed',
  version: 1,
  aggregate: 'domain',
  data: domainData,
});

/** Redirects of a store were added, changed or removed, one or many at once (P5-WP6). */
export const redirectsChanged = defineEvent({
  type: 'redirects.changed',
  version: 1,
  aggregate: 'store',
  data: z.object({ storeId: typeIdSchema('store') }),
});

/** A shopper sent the store a message (P5-WP6); its text stays in the store's own data. */
export const contactFormSubmitted = defineEvent({
  type: 'contact_form.submitted',
  version: 1,
  aggregate: 'formSubmission',
  data: z.object({ formSubmissionId: typeIdSchema('formSubmission') }),
});

const customerData = z.object({ customerId: typeIdSchema('customer') });

/**
 * A store has a new customer (P4-WP3): created by staff, or by a first sign-in. Events never carry
 * personal data: consumers read the customer.
 */
export const customerCreated = defineEvent({
  type: 'customer.created',
  version: 1,
  aggregate: 'customer',
  data: customerData,
});

/** A customer's details, state, consent or addresses changed (P4-WP3). */
export const customerUpdated = defineEvent({
  type: 'customer.updated',
  version: 1,
  aggregate: 'customer',
  data: customerData,
});

const paymentData = z.object({
  paymentSessionId: typeIdSchema('paymentSession'),
  cartId: typeIdSchema('cart'),
  /** A test payment moved no money. */
  mode: z.enum(['test', 'live']),
});

/**
 * A payment is approved and waits to be captured (P4-WP6): the shopper paid, and the provider gives
 * the money back unless it is. Consumers read the session for the amount.
 */
export const paymentAuthorized = defineEvent({
  type: 'payment.authorized',
  version: 1,
  aggregate: 'paymentSession',
  data: paymentData,
});

/** The money of a payment is the merchant's (P4-WP6). */
export const paymentCaptured = defineEvent({
  type: 'payment.captured',
  version: 1,
  aggregate: 'paymentSession',
  data: paymentData,
});

/** The provider declined a payment, or could not capture it (P4-WP6). */
export const paymentFailed = defineEvent({
  type: 'payment.failed',
  version: 1,
  aggregate: 'paymentSession',
  data: paymentData,
});

/**
 * A provider reports a dispute of a payment, or another state of one (P8-WP7; PAY-010). `orderId` is
 * `null` while no order has the payment. Consumers read the order for the rest.
 */
export const paymentDisputed = defineEvent({
  type: 'payment.disputed',
  version: 1,
  aggregate: 'paymentSession',
  data: z.object({
    paymentSessionId: typeIdSchema('paymentSession'),
    disputeId: typeIdSchema('paymentDispute'),
    orderId: typeIdSchema('order').nullable(),
    /** The first word of it; else it changed. */
    isNew: z.boolean(),
    status: z.enum(['needs_response', 'under_review', 'won', 'lost']),
    amount: z.object({ amount: z.int().positive(), currency: z.string() }),
  }),
});

/** A shopper gave their email at the checkout, for the first time for this cart (P4-WP7). */
export const checkoutStarted = defineEvent({
  type: 'checkout.started',
  version: 1,
  aggregate: 'cart',
  data: z.object({ cartId: typeIdSchema('cart') }),
});

/** The shopper left it, for as long as the store's checkout settings say; once per cart (P6-WP3). */
export const checkoutAbandoned = defineEvent({
  type: 'checkout.abandoned',
  version: 1,
  aggregate: 'cart',
  data: z.object({ cartId: typeIdSchema('cart') }),
});

const orderData = z.object({
  orderId: typeIdSchema('order'),
  /** Paid in a provider's sandbox: no money moved. */
  test: z.boolean(),
});

/** An order was placed, paid or to be paid later (P4-WP7). */
export const orderPlaced = defineEvent({
  type: 'order.placed',
  version: 1,
  aggregate: 'order',
  data: orderData,
});

/** The money of an order is the merchant's (P4-WP7), or it cost nothing. */
export const orderPaid = defineEvent({
  type: 'order.paid',
  version: 1,
  aggregate: 'order',
  data: orderData,
});

/** Staff cancelled an order (P4-WP8). */
export const orderCancelled = defineEvent({
  type: 'order.cancelled',
  version: 1,
  aggregate: 'order',
  data: orderData,
});

/** An order was archived, opened again or tagged anew (P4-WP8). */
export const orderUpdated = defineEvent({
  type: 'order.updated',
  version: 1,
  aggregate: 'order',
  data: orderData,
});

const fulfillmentData = orderData.extend({ fulfillmentId: typeIdSchema('fulfillment') });
const refundData = orderData.extend({ refundId: typeIdSchema('refund') });

/** Units of an order were sent, all that were left or some of them (P4-WP9). */
export const orderFulfilled = defineEvent({
  type: 'order.fulfilled',
  version: 1,
  aggregate: 'order',
  data: fulfillmentData,
});

/** The tracking of what was sent changed (P4-WP9). */
export const fulfillmentUpdated = defineEvent({
  type: 'fulfillment.updated',
  version: 1,
  aggregate: 'order',
  data: fulfillmentData,
});

/** Staff asked for a refund the payment's provider has to make (P4-WP9): the worker asks it. */
export const refundRequested = defineEvent({
  type: 'refund.requested',
  version: 1,
  aggregate: 'order',
  data: refundData,
});

/** Staff asked for a held payment to be taken or given up (P6-WP7): the worker asks its provider. */
export const paymentActionRequested = defineEvent({
  type: 'order.payment_action_requested',
  version: 1,
  aggregate: 'order',
  data: orderData,
});

/** A held payment has to be taken soon, or its provider gives it back (P6-WP7). */
export const captureDue = defineEvent({
  type: 'order.capture_due',
  version: 1,
  aggregate: 'order',
  data: orderData,
});

/** Staff sent the payment link of a draft order to its customer (P6-WP7). */
export const draftOrderSent = defineEvent({
  type: 'draft_order.sent',
  version: 1,
  aggregate: 'draftOrder',
  data: z.object({ draftOrderId: typeIdSchema('draftOrder'), cartId: typeIdSchema('cart') }),
});

/** What shoppers see of a record's custom data changed (P6-WP8). */
export const metafieldsChanged = defineEvent({
  type: 'metafields.changed',
  version: 1,
  aggregate: 'store',
  data: z.object({
    ownerType: z.enum(['product', 'variant', 'collection']),
    ownerId: z.union([
      typeIdSchema('product'),
      typeIdSchema('variant'),
      typeIdSchema('collection'),
    ]),
  }),
});

/** A field shoppers can be shown was renamed, shown, hidden or deleted (P6-WP8). */
export const metafieldDefinitionChanged = defineEvent({
  type: 'metafield_definition.changed',
  version: 1,
  aggregate: 'metafieldDefinition',
  data: z.object({ metafieldDefinitionId: typeIdSchema('metafieldDefinition') }),
});

/** What shoppers see of a product's reviews changed (P6-WP8). */
export const reviewChanged = defineEvent({
  type: 'review.changed',
  version: 1,
  aggregate: 'review',
  data: z.object({ reviewId: typeIdSchema('review'), productId: typeIdSchema('product') }),
});

/** It is time to ask the shopper of an order what they think of it; once per order (P6-WP8). */
export const reviewRequested = defineEvent({
  type: 'review.requested',
  version: 1,
  aggregate: 'order',
  data: z.object({ orderId: typeIdSchema('order') }),
});

/** Variants fell to their low-stock threshold since the store was last told (P6-WP8). */
export const stockLow = defineEvent({
  type: 'inventory.stock_low',
  version: 1,
  aggregate: 'store',
  data: z.object({
    /** Of this telling, for the email about it. */
    digestId: z.uuid(),
    /** The least left first; at most 50. */
    variantIds: z.array(typeIdSchema('variant')).min(1).max(50),
    count: z.int().positive(),
  }),
});

/** Money of an order was given back (P4-WP9). */
export const orderRefunded = defineEvent({
  type: 'order.refunded',
  version: 1,
  aggregate: 'order',
  data: refundData,
});

/** A webhook was switched off, as nothing arrived for a week (P8-WP2). Staff are told. */
export const webhookDisabled = defineEvent({
  type: 'webhook.disabled',
  version: 1,
  aggregate: 'webhook',
  data: z.object({
    webhookId: typeIdSchema('webhook'),
    name: z.string(),
    /** The host of its address. */
    host: z.string(),
    failingSince: z.iso.datetime(),
  }),
});

/** An app traded its first code in a store: it is there, with what it may do (P8-WP3). */
export const appInstalled = defineEvent({
  type: 'app.installed',
  version: 1,
  aggregate: 'appInstallation',
  data: z.object({
    appId: typeIdSchema('app'),
    installationId: typeIdSchema('appInstallation'),
    permissions: z.array(z.string()),
  }),
});

/** Somebody took an app out of a store: its tokens have stopped (P8-WP3). */
export const appUninstalled = defineEvent({
  type: 'app.uninstalled',
  version: 1,
  aggregate: 'appInstallation',
  data: z.object({
    appId: typeIdSchema('app'),
    installationId: typeIdSchema('appInstallation'),
  }),
});

/** What an app adds to every page of a store was switched on or off (P8-WP6). */
export const appExtensionsChanged = defineEvent({
  type: 'app.extensions_changed',
  version: 1,
  aggregate: 'appInstallation',
  data: z.object({
    appId: typeIdSchema('app'),
    installationId: typeIdSchema('appInstallation'),
    active: z.array(z.string()).meta({ description: 'The handles of those that are on.' }),
  }),
});

export const EVENT_CATALOG: readonly EventDefinition[] = Object.freeze([
  storeCreated,
  storeStatusChanged,
  storeUpdated,
  subscriptionChanged,
  subscriptionReminderDue,
  productCreated,
  productUpdated,
  productDeleted,
  inventoryLevelChanged,
  collectionCreated,
  collectionUpdated,
  collectionDeleted,
  themePublished,
  menuCreated,
  menuUpdated,
  menuDeleted,
  pageCreated,
  pageUpdated,
  pageDeleted,
  blogChanged,
  articleChanged,
  redirectsChanged,
  domainVerified,
  domainRemoved,
  domainPrimaryChanged,
  contactFormSubmitted,
  policyUpdated,
  customerCreated,
  customerUpdated,
  paymentAuthorized,
  paymentCaptured,
  paymentFailed,
  paymentDisputed,
  checkoutStarted,
  checkoutAbandoned,
  orderPlaced,
  orderPaid,
  orderCancelled,
  orderUpdated,
  orderFulfilled,
  fulfillmentUpdated,
  refundRequested,
  paymentActionRequested,
  captureDue,
  draftOrderSent,
  orderRefunded,
  metafieldsChanged,
  metafieldDefinitionChanged,
  reviewChanged,
  reviewRequested,
  stockLow,
  webhookDisabled,
  appInstalled,
  appUninstalled,
  appExtensionsChanged,
]);

/** The definition of `type` at `version`, if the catalog has it. */
export function eventDefinition(type: string, version: number): EventDefinition | undefined {
  return EVENT_CATALOG.find((event) => event.type === type && event.version === version);
}
