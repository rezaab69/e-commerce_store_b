// The cases of the tenant isolation suite (testing strategy §5.1; P1.3.4), generated from the
// route contracts, so a new store route is covered without anyone writing a test for it. For
// every route of a store, an actor of the attacker's store tries the victim's resources:
//
// - `path`: the victim's identifiers in the path, as the attacker; expected 404 and nothing of
//   the victim in the response.
// - `query` and `body`: the attacker's own store in the path, the victim's identifiers in the
//   query or the body wherever the contract has a field of that name; expected nothing of the
//   victim in the response.
// - In the Storefront API the store is the credential's, so the attacker sends its own and the
//   victim's identifiers in the path; the suite expects nothing of the victim either.
// - `own`: the victim's identifiers as the victim: the control, which must not be 401 or 404, so
//   the attacks above do not pass merely because the route refuses everyone.
//
// The completeness gate: a route whose identifiers the two-store fixture does not provide is a
// problem, and the suite fails until the fixture covers it.
import { type RouteContract, storeScopeOf } from '@sb/contracts';
import { encodeTypeId, type Uuid } from '@sb/core';
import { z } from 'zod';

/**
 * The identifiers the two-store fixture provides for each store, by parameter name: the store, a
 * member of it (its owner), an open invitation to it, a media file of its library, a product, a
 * collection, a bulk job, its published theme with a template, a revision and
 * a preview link of it, and a publishable key; the
 * product and the collection as the Storefront API addresses them, by identifiers that no other
 * store has; the kind of resource a sitemap lists (`products`), the same in every store; and a
 * cart with a line, a variant it can hold, and the token that proves the cart; and a customer with
 * an address and the token of a session; and a shipping zone with a rate, a tax rate, and a
 * discount with its code, which both stores write alike; a payment method; and an order
 * with the token of its page and a shipment; and a type of email, the same in every store; and a
 * page, a blog with an article, a redirect, and a domain; and a customer segment, and the token of
 * a marketing email's link; and a report, a product feed's channel, a language and a type of document,
 * the same in every store; and a draft order and a way to collect orders; and a field of the
 * merchant's own, and a review of the product by the order's shopper; and a role of the store's own,
 * and a batch of unique codes of the discount; a dispute of the order's payment;
 * and a saved view of the product list.
 */
const FIXTURE_IDENTIFIERS = [
  'storeId',
  'userId',
  'invitationId',
  'mediaId',
  'productId',
  'collectionId',
  'jobId',
  'themeId',
  'revisionId',
  'linkId',
  'key',
  'publishableKeyId',
  'productHandle',
  'collectionHandle',
  'menuId',
  'menuHandle',
  'pageId',
  'pageHandle',
  'blogId',
  'blogHandle',
  'articleId',
  'articleHandle',
  'redirectId',
  'domainId',
  'resource',
  'cartId',
  'lineId',
  'variantId',
  'cartToken',
  'customerId',
  'addressId',
  'customerToken',
  'segmentId',
  'token',
  'shippingZoneId',
  'shippingRateId',
  'taxRateId',
  'discountId',
  'batchId',
  'roleId',
  'paymentProviderId',
  'code',
  'orderId',
  'fulfillmentId',
  'disputeId',
  'savedViewId',
  'savedSectionId',
  'orderToken',
  'returnUrl',
  'type',
  'policyType',
  'report',
  'channel',
  'locale',
  'draftOrderId',
  'invoiceId',
  'deliveryOptionId',
  'documentType',
  'metafieldDefinitionId',
  'reviewId',
  'apiTokenId',
  'webhookId',
  'webhookDeliveryId',
  'appInstallationId',
  'appId',
] as const;

export type StoreIdentifiers = Readonly<Record<(typeof FIXTURE_IDENTIFIERS)[number], string>>;

export interface IsolationCase {
  readonly route: RouteContract;
  readonly channel: 'path' | 'query' | 'body' | 'own';
  readonly url: string;
  /** `undefined` for routes without a body. */
  readonly body: Readonly<Record<string, unknown>> | undefined;
  /** The token of the cart in the path: the attacker is given even the victim's. */
  readonly cartToken?: string;
  /** The token of the shopper's session, on routes that need one: again even the victim's. */
  readonly customerToken?: string;
}

/** A line of no order: the order is looked for first. */
const NO_LINE = '0193a9c4-1a2b-7c3d-8e4f-0000000000ff' as Uuid;

/** Bodies of routes that check their input before they look for the resource of the path. */
const VALID_BODIES: Readonly<
  Record<string, (ids: StoreIdentifiers) => Readonly<Record<string, unknown>>>
> = Object.freeze({
  applyCartDiscountCode: ({ code }: StoreIdentifiers) => ({ code }),
  addCartLine: ({ variantId }: StoreIdentifiers) => ({ variantId, quantity: 1 }),
  createOwnAddress: () => ({
    address1: '1 Main St',
    postalCode: '10115',
    city: 'Berlin',
    countryCode: 'DE',
  }),
  selectCartShippingRate: () => ({ code: 'standard' }),
  createPaymentSession: ({ paymentProviderId, returnUrl }: StoreIdentifiers) => ({
    paymentMethodId: paymentProviderId,
    returnUrl,
  }),
  updateEmailPreferences: () => ({ marketing: false }),
  updateProductFeed: () => ({ enabled: true }),
  previewEmailTemplate: () => ({ subject: 'Hello', title: 'Hello', body: 'Hello' }),
  replaceEmailTemplate: () => ({ subject: 'Hello', title: 'Hello', body: 'Hello' }),
  recordStorefrontEvent: () => ({ type: 'page_view', path: '/' }),
  recordConsent: () => ({
    consentId: NO_LINE,
    analytics: false,
    marketing: false,
    region: 'opt_in',
    version: 1,
  }),
  writeReview: ({ storeId }: StoreIdentifiers) => ({ rating: 5, authorName: 'Sam', body: storeId }),
  updateProductMetafields: () => ({ values: {} }),
  updateVariantMetafields: () => ({ values: {} }),
  updateCollectionMetafields: () => ({ values: {} }),
  updateCustomerMetafields: () => ({ values: {} }),
  updateOrderMetafields: () => ({ values: {} }),
  moderateReview: () => ({ status: 'published' }),
  fulfillOrder: () => ({ lines: [{ lineId: encodeTypeId('ol', NO_LINE), quantity: 1 }] }),
  refundOrder: () => ({ amount: { amount: 1 }, method: 'manual', reason: 'other' }),
  // Without a cart there is nothing to claim.
  claimCart: ({ cartId, cartToken }: StoreIdentifiers) => ({
    cart: { id: cartId, token: cartToken },
  }),
});

/** Whether a route's path names a resource of one store: another store's answers 404. */
export function namesStoreResource(route: RouteContract): boolean {
  return (
    storeScopeOf(route) === 'store-path' ||
    /\{((product|collection|menu|page|blog)Handle|cartId|orderToken|token)\}/.test(route.path)
  );
}

const PLACEHOLDER = /\{([^}]+)\}/g;

function isFixtureIdentifier(name: string): name is keyof StoreIdentifiers {
  return (FIXTURE_IDENTIFIERS as readonly string[]).includes(name);
}

function fill(path: string, ids: StoreIdentifiers): string {
  return path.replaceAll(PLACEHOLDER, (_, name: string) =>
    isFixtureIdentifier(name) ? encodeURIComponent(ids[name]) : `{${name}}`,
  );
}

/** The fields of an object schema that name a fixture identifier. */
function identifierFields(schema: z.ZodType | undefined): (keyof StoreIdentifiers)[] {
  if (!(schema instanceof z.ZodObject)) return [];
  return Object.keys(schema.shape).filter(isFixtureIdentifier);
}

export function buildIsolationCases(
  routes: readonly RouteContract[],
  victim: StoreIdentifiers,
  attacker: StoreIdentifiers,
): { readonly cases: IsolationCase[]; readonly problems: string[] } {
  const cases: IsolationCase[] = [];
  const problems: string[] = [];
  for (const route of routes) {
    const scope = storeScopeOf(route);
    if (scope === null) continue;
    const name = `${route.operationId} (${route.method} ${route.path})`;
    const missing = [...route.path.matchAll(PLACEHOLDER)]
      .map(([, placeholder]) => placeholder ?? '')
      .filter((placeholder) => !isFixtureIdentifier(placeholder));
    if (missing.length > 0) {
      problems.push(
        `${name}: the two-store fixture has no ${missing.map((m) => `{${m}}`).join(', ')}`,
      );
      continue;
    }
    const bodyOf = (ids: StoreIdentifiers) =>
      route.body === undefined ? undefined : (VALID_BODIES[route.operationId]?.(ids) ?? {});
    const proof = ({ cartToken, customerToken }: StoreIdentifiers) => ({
      ...(route.cartToken === true ? { cartToken } : {}),
      ...(route.customerToken === true ? { customerToken } : {}),
    });
    cases.push({
      route,
      channel: 'path',
      url: fill(route.path, victim),
      body: bodyOf(attacker),
      ...proof(victim),
    });
    const queryFields = identifierFields(route.query);
    if (queryFields.length > 0) {
      const query = new URLSearchParams(queryFields.map((field) => [field, victim[field]]));
      cases.push({
        route,
        channel: 'query',
        url: `${fill(route.path, attacker)}?${query.toString()}`,
        body: bodyOf(attacker),
        ...proof(attacker),
      });
    }
    const bodyFields = identifierFields(route.body);
    if (bodyFields.length > 0) {
      cases.push({
        route,
        channel: 'body',
        url: fill(route.path, attacker),
        body: {
          ...bodyOf(attacker),
          ...Object.fromEntries(bodyFields.map((field) => [field, victim[field]])),
        },
        ...proof(attacker),
      });
    }
    cases.push({
      route,
      channel: 'own',
      url: fill(route.path, victim),
      body: bodyOf(victim),
      ...proof(victim),
    });
  }
  return { cases, problems };
}
