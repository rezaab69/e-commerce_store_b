// The isolation suite's cases and its completeness gate (testing strategy §5.1; P1.3.4). The gate
// runs with the unit tests, so a tenant route the two-store fixture cannot exercise fails
// `pnpm test`, before the integration run.
import {
  addCartLine,
  defineRoute,
  getStorefrontTheme,
  Problem,
  removeMember,
  revokeInvitation,
  ROUTE_CONTRACTS,
  storeScopeOf,
  updateOwnAddress,
  updateStore,
} from '@sb/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  buildIsolationCases,
  namesStoreResource,
  type StoreIdentifiers,
} from './isolation-cases.ts';

const victim: StoreIdentifiers = {
  storeId: 'store_victim',
  userId: 'usr_victim',
  invitationId: 'inv_victim',
  mediaId: 'med_victim',
  productId: 'prod_victim',
  collectionId: 'col_victim',
  jobId: 'job_victim',
  themeId: 'thi_victim',
  revisionId: 'trev_victim',
  linkId: 'pvl_victim',
  key: 'index',
  publishableKeyId: 'pkey_victim',
  productHandle: 'prod_victim',
  collectionHandle: 'col_victim',
  menuId: 'menu_victim',
  menuHandle: 'menu_victim',
  pageId: 'page_victim',
  pageHandle: 'page_victim',
  blogId: 'blog_victim',
  blogHandle: 'blog_victim',
  articleId: 'art_victim',
  articleHandle: 'art_victim',
  redirectId: 'rdr_victim',
  domainId: 'dom_victim',
  resource: 'products',
  cartId: 'cart_victim',
  lineId: 'cl_victim',
  variantId: 'var_victim',
  cartToken: 'token_victim',
  customerId: 'cus_victim',
  addressId: 'addr_victim',
  customerToken: 'session_victim',
  segmentId: 'seg_victim',
  token: 'link_victim',
  shippingZoneId: 'sz_victim',
  shippingRateId: 'sr_victim',
  taxRateId: 'tax_victim',
  discountId: 'disc_victim',
  batchId: 'dcb_victim',
  disputeId: 'pdp_victim',
  savedViewId: 'view_victim',
  savedSectionId: 'ssec_victim',
  roleId: 'role_victim',
  paymentProviderId: 'pm_victim',
  code: 'TEN',
  orderId: 'ord_victim',
  fulfillmentId: 'ful_ord_victim',
  orderToken: 'order-token',
  returnUrl: 'https://store.example/checkout/return',
  type: 'order_confirmation',
  policyType: 'refund',
  report: 'sales_by_day',
  channel: 'google',
  locale: 'en',
  draftOrderId: 'dord_victim',
  invoiceId: 'binv_victim',
  deliveryOptionId: 'dopt_victim',
  metafieldDefinitionId: 'mfd_victim',
  reviewId: 'rev_victim',
  apiTokenId: 'tok_victim',
  webhookId: 'wh_victim',
  webhookDeliveryId: 'whd_victim',
  appInstallationId: 'apin_victim',
  appId: 'app_victim',
  documentType: 'invoice',
};
const attacker: StoreIdentifiers = {
  storeId: 'store_attacker',
  userId: 'usr_attacker',
  invitationId: 'inv_attacker',
  mediaId: 'med_attacker',
  productId: 'prod_attacker',
  collectionId: 'col_attacker',
  jobId: 'job_attacker',
  themeId: 'thi_attacker',
  revisionId: 'trev_attacker',
  linkId: 'pvl_attacker',
  key: 'index',
  publishableKeyId: 'pkey_attacker',
  productHandle: 'prod_attacker',
  collectionHandle: 'col_attacker',
  menuId: 'menu_attacker',
  menuHandle: 'menu_attacker',
  pageId: 'page_attacker',
  pageHandle: 'page_attacker',
  blogId: 'blog_attacker',
  blogHandle: 'blog_attacker',
  articleId: 'art_attacker',
  articleHandle: 'art_attacker',
  redirectId: 'rdr_attacker',
  domainId: 'dom_attacker',
  resource: 'products',
  cartId: 'cart_attacker',
  lineId: 'cl_attacker',
  variantId: 'var_attacker',
  cartToken: 'token_attacker',
  customerId: 'cus_attacker',
  addressId: 'addr_attacker',
  customerToken: 'session_attacker',
  segmentId: 'seg_attacker',
  token: 'link_attacker',
  shippingZoneId: 'sz_attacker',
  shippingRateId: 'sr_attacker',
  taxRateId: 'tax_attacker',
  discountId: 'disc_attacker',
  batchId: 'dcb_attacker',
  disputeId: 'pdp_attacker',
  savedViewId: 'view_attacker',
  savedSectionId: 'ssec_attacker',
  roleId: 'role_attacker',
  paymentProviderId: 'pm_attacker',
  code: 'TEN',
  orderId: 'ord_attacker',
  fulfillmentId: 'ful_ord_attacker',
  orderToken: 'other-order-token',
  returnUrl: 'https://other.example/checkout/return',
  type: 'order_confirmation',
  policyType: 'refund',
  report: 'sales_by_day',
  channel: 'google',
  locale: 'en',
  draftOrderId: 'dord_attacker',
  invoiceId: 'binv_attacker',
  deliveryOptionId: 'dopt_attacker',
  metafieldDefinitionId: 'mfd_attacker',
  reviewId: 'rev_attacker',
  apiTokenId: 'tok_attacker',
  webhookId: 'wh_attacker',
  webhookDeliveryId: 'whd_attacker',
  appInstallationId: 'apin_attacker',
  appId: 'app_attacker',
  documentType: 'invoice',
};

const getThing = defineRoute({
  operationId: 'getThing',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/things/{thingId}',
  summary: 'Get a thing',
  permission: 'store:read',
  params: z.object({ storeId: z.string(), thingId: z.string() }),
  responses: { 200: z.object({}), 401: Problem, 403: Problem, 404: Problem },
});

const moveThings = defineRoute({
  operationId: 'moveThings',
  surface: 'admin',
  method: 'POST',
  path: '/admin/v1/stores/{storeId}/moves',
  summary: 'Moves things between stores',
  permission: 'store:manage',
  audit: 'things.changed',
  params: z.object({ storeId: z.string() }),
  query: z.object({ storeId: z.string(), limit: z.coerce.number().optional() }),
  body: z.object({ storeId: z.string(), note: z.string() }),
  responses: { 200: z.object({}), 401: Problem, 403: Problem, 404: Problem },
});

const browse = defineRoute({
  operationId: 'browse',
  surface: 'storefront',
  method: 'GET',
  path: '/storefront/v1/products/{productHandle}',
  summary: 'Browse',
  params: z.object({ productHandle: z.string() }),
  responses: { 200: z.object({}), 401: Problem, 403: Problem, 404: Problem },
});

describe('buildIsolationCases', () => {
  it('covers every store route of the API with the two-store fixture', () => {
    const { cases, problems } = buildIsolationCases(ROUTE_CONTRACTS, victim, attacker);
    const storeRoutes = ROUTE_CONTRACTS.filter((route) => storeScopeOf(route) !== null);

    expect(problems).toEqual([]);
    expect(storeRoutes.length).toBeGreaterThan(0);
    for (const route of storeRoutes) {
      expect(
        cases.filter((c) => c.route === route).map(({ channel }) => channel),
        route.operationId,
      ).toEqual(expect.arrayContaining(['path', 'own']));
    }
  });

  it('fills a member’s and an invitation’s identifier from the fixture', () => {
    const { cases } = buildIsolationCases([removeMember, revokeInvitation], victim, attacker);

    expect(cases.map(({ channel, url }) => `${channel} ${url}`)).toEqual([
      'path /admin/v1/stores/store_victim/members/usr_victim',
      'own /admin/v1/stores/store_victim/members/usr_victim',
      'path /admin/v1/stores/store_victim/invitations/inv_victim',
      'own /admin/v1/stores/store_victim/invitations/inv_victim',
    ]);
  });

  it('makes no cases for routes outside every store', () => {
    const { cases } = buildIsolationCases(ROUTE_CONTRACTS, victim, attacker);

    expect(cases.every(({ route }) => storeScopeOf(route) !== null)).toBe(true);
  });

  it('addresses the victim’s resources by path, and its own as the control', () => {
    const { cases } = buildIsolationCases([updateStore], victim, attacker);

    expect(cases.map(({ channel, url, body }) => ({ channel, url, body }))).toEqual([
      { channel: 'path', url: '/admin/v1/stores/store_victim', body: {} },
      { channel: 'own', url: '/admin/v1/stores/store_victim', body: {} },
    ]);
  });

  it('names the victim’s identifiers in a filter and in the body, from the attacker’s store', () => {
    const { cases, problems } = buildIsolationCases([moveThings], victim, attacker);

    expect(problems).toEqual([]);
    expect(cases.map(({ channel, url, body }) => ({ channel, url, body }))).toEqual([
      { channel: 'path', url: '/admin/v1/stores/store_victim/moves', body: {} },
      {
        channel: 'query',
        url: '/admin/v1/stores/store_attacker/moves?storeId=store_victim',
        body: {},
      },
      {
        channel: 'body',
        url: '/admin/v1/stores/store_attacker/moves',
        body: { storeId: 'store_victim' },
      },
      { channel: 'own', url: '/admin/v1/stores/store_victim/moves', body: {} },
    ]);
  });

  it('fails the gate for a store route whose identifiers the fixture does not provide', () => {
    const { cases, problems } = buildIsolationCases([getThing], victim, attacker);

    expect(cases).toEqual([]);
    expect(problems).toEqual([
      'getThing (GET /admin/v1/stores/{storeId}/things/{thingId}): the two-store fixture has no {thingId}',
    ]);
  });

  it('addresses the victim’s resources in the Storefront API, whose paths name no store', () => {
    const { cases, problems } = buildIsolationCases([browse], victim, attacker);

    expect(problems).toEqual([]);
    expect(cases.map(({ channel, url }) => `${channel} ${url}`)).toEqual([
      'path /storefront/v1/products/prod_victim',
      'own /storefront/v1/products/prod_victim',
    ]);
    expect([browse, updateStore, getStorefrontTheme].map(namesStoreResource)).toEqual([
      true,
      true,
      false,
    ]);
  });

  it('tries another store’s cart even with its token, and its variant in the attacker’s cart', () => {
    const { cases } = buildIsolationCases([addCartLine], victim, attacker);
    const lines = (who: string) => `/storefront/v1/carts/cart_${who}/lines`;

    expect(
      cases.map(({ channel, url, body, cartToken }) => [channel, url, body, cartToken]),
    ).toEqual([
      ['path', lines('victim'), { variantId: 'var_attacker', quantity: 1 }, 'token_victim'],
      ['body', lines('attacker'), { variantId: 'var_victim', quantity: 1 }, 'token_attacker'],
      ['own', lines('victim'), { variantId: 'var_victim', quantity: 1 }, 'token_victim'],
    ]);
    expect(namesStoreResource(addCartLine)).toBe(true);
  });

  it('tries another store’s shopper even with the token of the session', () => {
    const { cases } = buildIsolationCases([updateOwnAddress], victim, attacker);
    const address = '/storefront/v1/customers/me/addresses/addr_victim';

    expect(cases.map(({ channel, url, customerToken }) => [channel, url, customerToken])).toEqual([
      ['path', address, 'session_victim'],
      ['own', address, 'session_victim'],
    ]);
  });
});
