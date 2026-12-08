// A stand-in for the admin's API client in component tests: each operation is a spy that answers
// from fixtures, and an operation a test does not expect fails loudly. Errors are built as the
// typed client builds them, so that the screens' error handling is what runs.
import { ApiError } from '@sb/api-client';
import { type Problem, ROLE_DEFINITIONS } from '@sb/contracts';
import { vi } from 'vitest';

import type { AdminApi, Answer, Me, MeStore } from '../src/api.ts';

const SUFFIX = '01h455vb4pex5vsknk084sn0';

export const IDS = {
  user: `usr_${SUFFIX}2q`,
  otherUser: `usr_${SUFFIX}3q`,
  organization: `org_${SUFFIX}2q`,
  store: `store_${SUFFIX}2q`,
  otherStore: `store_${SUFFIX}3q`,
  ownerRole: `role_${SUFFIX}2q`,
  adminRole: `role_${SUFFIX}3q`,
  analystRole: `role_${SUFFIX}4q`,
  viewerRole: `role_${SUFFIX}5q`,
  invitation: `inv_${SUFFIX}2q`,
} as const;

const OWNER = { id: IDS.ownerRole, key: 'owner', name: 'Owner' };
const ANALYST = { id: IDS.analystRole, key: 'analyst', name: 'Analyst' };
/** The Analyst preset's permissions, as the API grants them: every `read` permission. */
const ANALYST_PERMISSIONS = ROLE_DEFINITIONS.analyst.permissions;

/** Every permission the Owner role has in P1. */
const OWNER_PERMISSIONS = [
  'store:read',
  'store:manage',
  'store:transfer',
  'settings:read',
  'settings:write',
  'staff:manage',
] as const satisfies MeStore['permissions'];

export const ENTITLEMENTS: MeStore['entitlements'] = {
  'stores.max': 1,
  'staff.max': 3,
  'products.max': 100,
  'storage.max_bytes': 1_000_000,
  'themes.max_instances': 2,
  'domains.custom': false,
  'discounts.automatic': false,
  'checkout.abandoned_recovery': false,
  'analytics.reports': false,
  'api.access': false,
  'branding.remove_badge': false,
  transaction_fee_bps: 200,
  'support.level': 'standard',
};

export function storeOfMe(overrides: Partial<MeStore> = {}): MeStore {
  return {
    id: IDS.store,
    organizationId: IDS.organization,
    name: 'Northwind Lamps',
    handle: 'northwind',
    status: 'trial',
    role: OWNER,
    permissions: [...OWNER_PERMISSIONS],
    entitlements: ENTITLEMENTS,
    flags: {},
    ...overrides,
  };
}

export function me(overrides: Partial<Me> = {}): Me {
  return {
    user: {
      id: IDS.user,
      email: 'ada@example.com',
      name: 'Ada Lovelace',
      locale: 'en',
      emailVerified: true,
    },
    organizations: [{ id: IDS.organization, name: 'Northwind', role: 'owner' }],
    stores: [storeOfMe()],
    flags: {},
    ...overrides,
  };
}

/** A staff member with the Analyst preset: everything to read, nothing to change. */
export function analystMe(): Me {
  return me({
    organizations: [],
    stores: [storeOfMe({ role: ANALYST, permissions: [...ANALYST_PERMISSIONS] })],
  });
}

/** A staff member with a custom role that opens Home and nothing else. */
export function homeOnlyMe(): Me {
  return me({
    organizations: [],
    stores: [
      storeOfMe({
        role: { id: IDS.viewerRole, key: 'viewer', name: 'Viewer' },
        permissions: ['store:read'],
      }),
    ],
  });
}

export const STORE: Answer<'getStore'> = {
  id: IDS.store,
  organizationId: IDS.organization,
  handle: 'northwind',
  name: 'Northwind Lamps',
  status: 'trial',
  countryCode: 'DE',
  currencyCode: 'EUR',
  timezone: 'Europe/Berlin',
  defaultLocale: 'de',
  primaryDomain: 'northwind.stores.localhost',
  createdAt: '2026-12-01T09:00:00.000Z',
  launchedAt: null,
};

export const GENERAL: Answer<'getGeneralSettings'> = {
  name: 'Northwind Lamps',
  timezone: 'Europe/Berlin',
  contactEmail: '',
  legalName: '',
  address: { line1: '', line2: '', city: '', region: '', postalCode: '' },
  unitSystem: 'metric',
  weightUnit: 'kg',
  orderNumberPrefix: '#',
  orderNumberSuffix: '',
  version: 1,
};

const ROLES: Answer<'listRoles'> = {
  data: [
    { ...OWNER, kind: 'system', permissions: [...OWNER_PERMISSIONS] },
    { id: IDS.adminRole, key: 'admin', name: 'Admin', kind: 'system', permissions: [] },
    { ...ANALYST, kind: 'preset', permissions: [...ANALYST_PERMISSIONS] },
  ],
  page: { nextCursor: null, hasMore: false },
};

export const MEMBERS: Answer<'listMembers'> = {
  data: [
    {
      userId: IDS.user,
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      role: OWNER,
      joinedAt: '2026-12-01T09:00:00.000Z',
    },
    {
      userId: IDS.otherUser,
      name: 'Grace Hopper',
      email: 'grace@example.com',
      role: ANALYST,
      joinedAt: '2026-12-02T09:00:00.000Z',
    },
  ],
  page: { nextCursor: null, hasMore: false },
};

export const INVITATION: Answer<'listInvitations'>['data'][number] = {
  id: IDS.invitation,
  email: 'alan@example.com',
  role: ANALYST,
  status: 'pending',
  invitedBy: { userId: IDS.user, name: 'Ada Lovelace' },
  sentAt: '2026-12-03T09:00:00.000Z',
  expiresAt: '2026-12-10T09:00:00.000Z',
  createdAt: '2026-12-03T09:00:00.000Z',
};

const CODES_BY_STATUS: Readonly<Record<number, Problem['code']>> = {
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  412: 'version_conflict',
  422: 'validation_error',
  429: 'rate_limited',
  500: 'internal_error',
};

/** The error the typed client raises for a problem response. */
export function problem(
  status: number,
  details: Partial<Problem> & { readonly current?: unknown } = {},
): ApiError {
  const { current, ...rest } = details;
  return new ApiError(`HTTP ${String(status)}`, {
    kind: 'status',
    operationId: 'test',
    status,
    requestId: 'req_test',
    current,
    problem: {
      type: 'about:blank',
      title: 'Problem',
      status,
      code: CODES_BY_STATUS[status] ?? 'bad_request',
      detail: '',
      requestId: 'req_test',
      errors: [],
      meta: {},
      ...rest,
    },
  });
}

/** What signing in answers. */
export function signedIn(): Answer<'signIn'> {
  return {
    user: me().user,
    session: { id: 'ses_01h455vb4pex5vsknk084sn02q', expiresAt: '2026-12-31T00:00:00.000Z' },
  };
}

export const networkError = (): ApiError =>
  new ApiError('down', { kind: 'network', operationId: 'test', status: null });

type Operations = { -readonly [K in keyof AdminApi]: ReturnType<typeof vi.fn<AdminApi[K]>> };

/** The default answers: a signed-in owner of one store. Override per test. */
function defaults(): Partial<{ [K in keyof AdminApi]: AdminApi[K] }> {
  return {
    getVersion: () => Promise.resolve({ service: 'api', version: '1.2.3', commit: null }),
    getMe: () => Promise.resolve(me()),
    getStore: () => Promise.resolve(STORE),
    getGeneralSettings: () => Promise.resolve(GENERAL),
    listRoles: () => Promise.resolve(ROLES),
    listMembers: () => Promise.resolve(MEMBERS),
    listInvitations: () =>
      Promise.resolve({ data: [INVITATION], page: { nextCursor: null, hasMore: false } }),
    signOut: () => Promise.resolve(undefined),
  };
}

export type FakeApi = AdminApi & Operations;

/** A fake client whose operations are spies; `overrides` replace the default answers. */
export function fakeApi(overrides: Partial<{ [K in keyof AdminApi]: AdminApi[K] }> = {}): FakeApi {
  const answers: Partial<Record<string, (...args: never[]) => unknown>> = {
    ...defaults(),
    ...overrides,
  };
  const spies = new Map<string, unknown>();
  return new Proxy({} as FakeApi, {
    get(_target, name) {
      if (typeof name !== 'string') return undefined;
      let spy = spies.get(name);
      if (spy === undefined) {
        const answer = answers[name];
        spy = vi.fn(answer ?? (() => Promise.reject(new Error(`the test did not expect ${name}`))));
        spies.set(name, spy);
      }
      return spy;
    },
  });
}
