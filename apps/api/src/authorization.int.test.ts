// The authorization matrix (testing strategy §5.5; P1-WP4 Verify), over HTTP into the API and its
// worker, with PostgreSQL and Valkey in containers. A store whose staff hold every system role and
// staff preset, each joined through an invitation. Every route of a store, discovered from the
// contracts, is called as each of them: a role that lacks the route's permission gets 403 and
// nothing of the store; a role that has it gets past authorization. The matrix fails if a route or
// a role was not exercised, so a new route joins it without anyone writing a test for it.
import {
  isPermission,
  type Permission,
  ROLE_DEFINITIONS,
  ROLE_KEYS,
  ROUTE_CONTRACTS,
  type RoleKey,
  type RouteContract,
  storeScopeOf,
} from '@sb/contracts';
import { createUuidV7Generator, encodeTypeId } from '@sb/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { type Harness, type Merchant, type Person, startHarness } from '../test/api-harness.ts';

let harness: Harness;
let merchant: Merchant;
const people = new Map<RoleKey, Person>();

const STORE_ROUTES: readonly RouteContract[] = ROUTE_CONTRACTS.filter(
  (route) => storeScopeOf(route) === 'store-path',
);

beforeAll(async () => {
  harness = await startHarness();
  merchant = await harness.merchantWithStore('matrix');
  // Everyone below is a member of the store only, never an owner or admin of its organization,
  // so each holds exactly the role under test; the Owner too joins by invitation.
  for (const key of ROLE_KEYS) people.set(key, await harness.staff(merchant, key));
});

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  // A role calls every route of the store in one session: a fast runner would spend the burst of
  // its bucket (API design §8) and be answered 429 instead of what the matrix asks about.
  await harness.resetRateLimits();
});

const ids = createUuidV7Generator();

/**
 * A request to `route` in the merchant's store that has no effect when allowed: identifiers of
 * resources that do not exist, and a body the contract refuses wherever the body has required
 * fields.
 */
function requestFor(route: RouteContract): { url: string; body: unknown } {
  const url = route.path.replaceAll(/\{([^}]+)\}/g, (_, name: string) => {
    if (name === 'storeId') return merchant.storeId;
    if (name === 'userId') return encodeTypeId('usr', ids.next());
    if (name === 'invitationId') return encodeTypeId('inv', ids.next());
    if (name === 'mediaId') return encodeTypeId('med', ids.next());
    if (name === 'productId') return encodeTypeId('prod', ids.next());
    if (name === 'collectionId') return encodeTypeId('col', ids.next());
    if (name === 'jobId') return encodeTypeId('job', ids.next());
    if (name === 'themeId') return encodeTypeId('thi', ids.next());
    if (name === 'revisionId') return encodeTypeId('trev', ids.next());
    if (name === 'linkId') return encodeTypeId('pvl', ids.next());
    if (name === 'publishableKeyId') return encodeTypeId('pkey', ids.next());
    if (name === 'menuId') return encodeTypeId('menu', ids.next());
    if (name === 'pageId') return encodeTypeId('page', ids.next());
    if (name === 'blogId') return encodeTypeId('blog', ids.next());
    if (name === 'articleId') return encodeTypeId('art', ids.next());
    if (name === 'domainId') return encodeTypeId('dom', ids.next());
    if (name === 'redirectId') return encodeTypeId('rdr', ids.next());
    if (name === 'orderId') return encodeTypeId('ord', ids.next());
    if (name === 'fulfillmentId') return encodeTypeId('ful', ids.next());
    if (name === 'customerId') return encodeTypeId('cus', ids.next());
    if (name === 'addressId') return encodeTypeId('addr', ids.next());
    if (name === 'shippingZoneId') return encodeTypeId('sz', ids.next());
    if (name === 'shippingRateId') return encodeTypeId('sr', ids.next());
    if (name === 'taxRateId') return encodeTypeId('tax', ids.next());
    if (name === 'discountId') return encodeTypeId('disc', ids.next());
    if (name === 'paymentProviderId') return encodeTypeId('pm', ids.next());
    if (name === 'key') return 'index';
    if (name === 'policyType') return 'refund';
    if (name === 'type') return 'order_confirmation';
    throw new Error(`${route.operationId}: the matrix has no identifier for {${name}}`);
  });
  return { url, body: route.body === undefined ? undefined : {} };
}

function permissionOf(route: RouteContract): Permission {
  const { permission } = route;
  if (permission === undefined || !isPermission(permission)) {
    throw new Error(`${route.operationId} declares no permission of the catalog`);
  }
  return permission;
}

const exercised = new Set<string>();

describe('the role × endpoint matrix (testing strategy §5.5)', () => {
  it('has routes of a store and staff in every role', () => {
    expect(STORE_ROUTES.length).toBeGreaterThan(0);
    expect([...people.keys()]).toEqual(ROLE_KEYS);
  });

  it.each(
    STORE_ROUTES.flatMap((route) =>
      ROLE_KEYS.map((key) => [route.operationId, key, route] as const),
    ),
  )('%s as %s', async (operationId, key, route) => {
    const person = people.get(key);
    if (person === undefined) throw new Error(`no ${key}`);
    const permission = permissionOf(route);
    const allowed = ROLE_DEFINITIONS[key].permissions.includes(permission);
    const { url, body } = requestFor(route);

    const reply = await harness.call(route.method, url, {
      cookie: person.cookie,
      ...(body === undefined ? {} : { body }),
      ...(route.idempotency === 'required' ? { headers: { 'idempotency-key': ids.next() } } : {}),
    });

    expect(reply.status, `${operationId} as ${key}`).toBeLessThan(500);
    if (allowed) {
      expect([401, 403], `${operationId} as ${key} is allowed`).not.toContain(reply.status);
      if (
        !/\{(userId|invitationId|mediaId|productId|collectionId|jobId|themeId|publishableKeyId|menuId|pageId|blogId|redirectId|domainId|customerId|orderId|shippingZoneId|shippingRateId|taxRateId|discountId|paymentProviderId|fulfillmentId)\}/.test(
          route.path,
        )
      ) {
        expect(reply.status, `${operationId} as ${key} enters the store`).not.toBe(404);
      }
    } else {
      expect(reply.status, `${operationId} as ${key} is refused`).toBe(403);
      expect(reply.body).toMatchObject({ code: 'forbidden', meta: { permission } });
      for (const marker of [merchant.storeName, merchant.handle, merchant.email]) {
        expect(reply.text).not.toContain(marker);
      }
    }
    exercised.add(`${operationId} ${key}`);
  });

  it('exercised every route of a store in every role (completeness gate)', () => {
    expect([...exercised].sort()).toEqual(
      STORE_ROUTES.flatMap(({ operationId }) =>
        ROLE_KEYS.map((key) => `${operationId} ${key}`),
      ).sort(),
    );
  });

  it('gives each role exactly its permissions in the store, as GET /me reports them', async () => {
    for (const key of ROLE_KEYS) {
      const me = await harness.call('GET', '/admin/v1/me', {
        cookie: people.get(key)?.cookie ?? '',
      });
      const stores = me.body.stores as {
        id: string;
        role: { key: string };
        permissions: string[];
      }[];

      expect(stores, key).toEqual([
        expect.objectContaining({
          id: merchant.storeId,
          role: expect.objectContaining({ key }) as unknown,
          permissions: ROLE_DEFINITIONS[key].permissions,
        }),
      ]);
    }
  });

  it('keeps staff out of the organization’s own routes', async () => {
    const analyst = people.get('analyst');
    const admin = people.get('admin');
    if (analyst === undefined || admin === undefined) throw new Error('no staff');
    const { organizationId } = merchant;

    for (const person of [analyst, admin]) {
      const created = await harness.call(
        'POST',
        `/admin/v1/organizations/${organizationId}/stores`,
        {
          cookie: person.cookie,
          body: {
            name: 'Side shop',
            handle: `side-${ids.next().slice(-8)}`,
            countryCode: 'DE',
            currencyCode: 'EUR',
            timezone: 'Europe/Berlin',
            defaultLocale: 'de',
          },
        },
      );
      const renamed = await harness.call('PATCH', `/admin/v1/organizations/${organizationId}`, {
        cookie: person.cookie,
        body: { name: 'Mine now' },
      });
      const members = await harness.call(
        'GET',
        `/admin/v1/organizations/${organizationId}/members`,
        { cookie: person.cookie },
      );

      expect([created.status, renamed.status, members.status]).toEqual([403, 403, 403]);
    }
  });
});
