// The authorization matrix (testing strategy §5.5; P1-WP4 Verify), over HTTP into the API and its
// worker, with PostgreSQL and Valkey in containers. A store whose staff hold every system role and
// staff preset, each joined through an invitation. Every route of a store, discovered from the
// contracts, is called as each of them: a role that lacks the route's permission gets 403 and
// nothing of the store; a role that has it gets past authorization. The matrix fails if a route or
// a role was not exercised, so a new route joins it without anyone writing a test for it. Two roles
// that the store made itself (P8.7.1) share the catalog between them, so that each route is open to
// one of them and closed to the other.
import {
  CUSTOM_ROLE_PERMISSIONS,
  isPermission,
  type Permission,
  ROLE_DEFINITIONS,
  PERMISSIONS,
  ROLE_KEYS,
  ROUTE_CONTRACTS,
  type RouteContract,
  storeScopeOf,
  withPrerequisites,
} from '@sb/contracts';
import { createUuidV7Generator, encodeTypeId, type IdPrefix } from '@sb/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { type Harness, type Merchant, type Person, startHarness } from '../test/api-harness.ts';
import { liftStaffLimit } from '../test/staff-limit.ts';

let harness: Harness;
let merchant: Merchant;
const people = new Map<string, Person>();

const STORE_ROUTES: readonly RouteContract[] = ROUTE_CONTRACTS.filter(
  (route) => storeScopeOf(route) === 'store-path',
);

const areaOf = (permission: string): string => permission.split(':')[0] ?? '';
/** Every other area of the store for each, but what only an owner holds. */
const AREAS = [...new Set(PERMISSIONS.map(areaOf))];
const ownRole = (half: number): readonly Permission[] =>
  withPrerequisites(
    CUSTOM_ROLE_PERMISSIONS.filter((permission) => AREAS.indexOf(areaOf(permission)) % 2 === half),
  );
const OWN_ROLES: Readonly<Record<string, readonly Permission[]>> = {
  'own-even': ownRole(0),
  'own-odd': ownRole(1),
};

const ROLES: Readonly<Record<string, readonly Permission[]>> = {
  ...Object.fromEntries(ROLE_KEYS.map((key) => [key, ROLE_DEFINITIONS[key].permissions])),
  ...OWN_ROLES,
};
const ROLE_NAMES = Object.keys(ROLES);

beforeAll(async () => {
  harness = await startHarness();
  merchant = await harness.merchantWithStore('matrix');
  await liftStaffLimit(harness.api, harness.env.SYSTEM_DATABASE_URL ?? '', merchant.storeUuid);
  // Everyone below is a member of the store only, never an owner or admin of its organization,
  // so each holds exactly the role under test; the Owner too joins by invitation.
  for (const key of ROLE_KEYS) people.set(key, await harness.staff(merchant, key));
  for (const [name, permissions] of Object.entries(OWN_ROLES)) {
    const role = await harness.call('POST', `/admin/v1/stores/${merchant.storeId}/roles`, {
      cookie: merchant.cookie,
      body: { name, permissions },
    });
    expect(role.status, role.text).toBe(201);
    people.set(name, await harness.staff(merchant, String(role.body.key), name));
  }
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

/** The resources of the paths, by parameter: none of them exists. */
const RESOURCES: Readonly<Record<string, IdPrefix>> = {
  userId: 'usr',
  invitationId: 'inv',
  mediaId: 'med',
  productId: 'prod',
  variantId: 'var',
  collectionId: 'col',
  jobId: 'job',
  themeId: 'thi',
  revisionId: 'trev',
  linkId: 'pvl',
  publishableKeyId: 'pkey',
  menuId: 'menu',
  pageId: 'page',
  blogId: 'blog',
  articleId: 'art',
  domainId: 'dom',
  redirectId: 'rdr',
  orderId: 'ord',
  fulfillmentId: 'ful',
  disputeId: 'pdp',
  savedViewId: 'view',
  savedSectionId: 'ssec',
  customerId: 'cus',
  segmentId: 'seg',
  addressId: 'addr',
  shippingZoneId: 'sz',
  shippingRateId: 'sr',
  taxRateId: 'tax',
  discountId: 'disc',
  batchId: 'dcb',
  roleId: 'role',
  paymentProviderId: 'pm',
  draftOrderId: 'dord',
  deliveryOptionId: 'dopt',
  metafieldDefinitionId: 'mfd',
  reviewId: 'rev',
  apiTokenId: 'tok',
  webhookId: 'wh',
  webhookDeliveryId: 'whd',
  appInstallationId: 'apin',
  appId: 'app',
  invoiceId: 'binv',
};

/** Parameters that every store has the same values of. */
const WORDS: Readonly<Record<string, string>> = {
  key: 'index',
  policyType: 'refund',
  type: 'order_confirmation',
  report: 'sales_by_day',
  channel: 'google',
  locale: 'en',
  documentType: 'invoice',
};

/**
 * A request to `route` in the merchant's store that has no effect when allowed: identifiers of
 * resources that do not exist, and a body the contract refuses wherever the body has required
 * fields.
 */
function requestFor(route: RouteContract): { url: string; body: unknown } {
  const url = route.path.replaceAll(/\{([^}]+)\}/g, (_, name: string) => {
    if (name === 'storeId') return merchant.storeId;
    const prefix = RESOURCES[name];
    if (prefix !== undefined) return encodeTypeId(prefix, ids.next());
    const word = WORDS[name];
    if (word !== undefined) return word;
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
    expect([...people.keys()]).toEqual(ROLE_NAMES);
  });

  it('opens each permission to one of the store’s own roles, but the owner’s to neither', () => {
    for (const permission of PERMISSIONS) {
      const holders = Object.values(OWN_ROLES).filter((held) => held.includes(permission));
      const expected = permission === 'store:read' ? 2 : 1;
      expect(holders, permission).toHaveLength(
        CUSTOM_ROLE_PERMISSIONS.includes(permission) ? expected : 0,
      );
    }
  });

  it.each(
    STORE_ROUTES.flatMap((route) =>
      ROLE_NAMES.map((key) => [route.operationId, key, route] as const),
    ),
  )('%s as %s', async (operationId, key, route) => {
    const person = people.get(key);
    if (person === undefined) throw new Error(`no ${key}`);
    const permission = permissionOf(route);
    const allowed = ROLES[key]?.includes(permission) ?? false;
    const { url, body } = requestFor(route);

    const reply = await harness.call(route.method, url, {
      cookie: person.cookie,
      ...(body === undefined ? {} : { body }),
      ...(route.idempotency === 'required' ? { headers: { 'idempotency-key': ids.next() } } : {}),
    });

    expect(reply.status, `${operationId} as ${key}`).toBeLessThan(500);
    if (allowed) {
      expect([401, 403], `${operationId} as ${key} is allowed`).not.toContain(reply.status);
      if (!Object.keys(RESOURCES).some((name) => route.path.includes(`{${name}}`))) {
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
        ROLE_NAMES.map((key) => `${operationId} ${key}`),
      ).sort(),
    );
  });

  it('gives each role exactly its permissions in the store, as GET /me reports them', async () => {
    for (const key of ROLE_NAMES) {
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
          role: expect.objectContaining(key in OWN_ROLES ? { name: key } : { key }) as unknown,
          permissions: ROLES[key],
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
