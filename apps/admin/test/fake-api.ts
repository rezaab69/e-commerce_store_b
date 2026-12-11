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
  product: `prod_${SUFFIX}2q`,
  otherProduct: `prod_${SUFFIX}3q`,
  variant: `var_${SUFFIX}2q`,
  otherVariant: `var_${SUFFIX}3q`,
  collection: `col_${SUFFIX}2q`,
  automatedCollection: `col_${SUFFIX}3q`,
  location: `loc_${SUFFIX}2q`,
  media: `med_${SUFFIX}2q`,
  otherMedia: `med_${SUFFIX}3q`,
  job: `job_${SUFFIX}2q`,
  otherJob: `job_${SUFFIX}3q`,
} as const;

const OWNER = { id: IDS.ownerRole, key: 'owner', name: 'Owner' };
const ANALYST = { id: IDS.analystRole, key: 'analyst', name: 'Analyst' };
/** The Analyst preset's permissions, as the API grants them: every `read` permission. */
const ANALYST_PERMISSIONS = ROLE_DEFINITIONS.analyst.permissions;

/** Every permission the Owner role has in P2. */
const OWNER_PERMISSIONS = [
  'store:read',
  'store:manage',
  'store:transfer',
  'settings:read',
  'settings:write',
  'staff:manage',
  'products:read',
  'products:write',
  'products:delete',
  'collections:read',
  'collections:write',
  'collections:delete',
  'inventory:read',
  'inventory:write',
  'media:read',
  'media:write',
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

const IMAGE = {
  thumbnailUrl: 'https://img.example/thumb.webp',
  sizes: [{ width: 640, url: 'https://img.example/640.webp' }],
};

export const MEDIA: Answer<'getMedia'> = {
  id: IDS.media,
  kind: 'image',
  status: 'ready',
  failureReason: null,
  filename: 'brass-lamp.jpg',
  mimeType: 'image/jpeg',
  byteSize: 245_000,
  width: 1200,
  height: 1200,
  alt: null,
  focalPoint: null,
  image: IMAGE,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  version: 1,
};

const VARIANT: Answer<'getProduct'>['variants'][number] = {
  id: IDS.variant,
  title: 'Default',
  optionValues: [],
  position: 1,
  sku: 'LAMP-1',
  barcode: null,
  price: { amount: 4900 },
  compareAtPrice: null,
  cost: null,
  taxable: true,
  requiresShipping: true,
  weightGrams: 1200,
  inventoryTracked: true,
  inventoryPolicy: 'deny',
  lowStockThreshold: null,
  mediaId: null,
};

/** A product without options: one variant, tracked, with one image. */
export const PRODUCT: Answer<'getProduct'> = {
  id: IDS.product,
  title: 'Brass desk lamp',
  handle: 'brass-desk-lamp',
  descriptionHtml: '<p>Warm light.</p>',
  status: 'active',
  vendor: 'Northwind',
  productType: 'Lamp',
  tags: ['brass'],
  seo: { title: null, description: null },
  publishedAt: '2026-12-01T10:00:00.000Z',
  options: [],
  variants: [VARIANT],
  media: [{ id: IDS.media, position: 1, alt: null, width: 1200, height: 1200, image: IMAGE }],
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-02T10:00:00.000Z',
  version: 4,
};

/** A product as lists show it. */
function summaryOf(product: Answer<'getProduct'>): Answer<'listProducts'>['data'][number] {
  const amounts = product.variants.map(({ price }) => price.amount);
  const { variants, media, ...fields } = product;
  return {
    ...fields,
    variantCount: variants.length,
    priceRange: { min: { amount: Math.min(...amounts) }, max: { amount: Math.max(...amounts) } },
    featuredMedia: media[0] ?? null,
  };
}

export const OTHER_PRODUCT: Answer<'getProduct'> = {
  ...PRODUCT,
  id: IDS.otherProduct,
  title: 'Linen shade',
  handle: 'linen-shade',
  status: 'draft',
  variants: [{ ...VARIANT, id: IDS.otherVariant, sku: 'SHADE-1', price: { amount: 1500 } }],
  media: [],
  version: 2,
};

export const COLLECTION: Answer<'getCollection'> = {
  id: IDS.collection,
  title: 'Desk lamps',
  handle: 'desk-lamps',
  descriptionHtml: '',
  kind: 'manual',
  rules: [],
  rulesMatch: 'all',
  sortOrder: 'manual',
  image: null,
  seo: { title: null, description: null },
  published: true,
  publishedAt: '2026-12-01T10:00:00.000Z',
  productsCount: 1,
  membershipPending: false,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  version: 3,
};

export const AUTOMATED_COLLECTION: Answer<'getCollection'> = {
  ...COLLECTION,
  id: IDS.automatedCollection,
  title: 'Brass',
  handle: 'brass',
  kind: 'automated',
  rules: [{ field: 'tag', relation: 'equals', value: 'brass' }],
  sortOrder: 'title_asc',
  productsCount: 12,
};

const LOCATION: Answer<'listLocations'>['data'][number] = {
  id: IDS.location,
  name: 'Main warehouse',
  isDefault: true,
  isActive: true,
  createdAt: '2026-12-01T09:00:00.000Z',
};

/** A product import that went through, with rows reported in its error report. */
export const IMPORT_JOB: Answer<'getBulkJob'> = {
  id: IDS.job,
  kind: 'product_import',
  status: 'succeeded',
  dryRun: false,
  filename: 'lamps.csv',
  filters: {},
  progress: { current: 40, total: 40 },
  summary: { created: 12, updated: 3, unchanged: 0, failed: 2 },
  issueCount: 2,
  failureReason: null,
  cancelRequested: false,
  result: null,
  errorReport: {
    url: 'https://storage.test/bulk/errors.csv?signature=1',
    filename: 'lamps-errors.csv',
    expiresAt: '2026-12-10T10:15:00.000Z',
  },
  createdAt: '2026-12-10T09:00:00.000Z',
  startedAt: '2026-12-10T09:00:01.000Z',
  finishedAt: '2026-12-10T09:00:30.000Z',
};

/** A product export that is running. */
export const EXPORT_JOB: Answer<'getBulkJob'> = {
  id: IDS.otherJob,
  kind: 'product_export',
  status: 'running',
  dryRun: false,
  filename: null,
  filters: { vendor: 'Lumen' },
  progress: { current: 100, total: null },
  summary: { created: 100, updated: 0, unchanged: 0, failed: 0 },
  issueCount: 0,
  failureReason: null,
  cancelRequested: false,
  result: null,
  errorReport: null,
  createdAt: '2026-12-10T09:05:00.000Z',
  startedAt: '2026-12-10T09:05:01.000Z',
  finishedAt: null,
};

export const LEVEL: Answer<'listInventoryLevels'>['data'][number] = {
  variantId: IDS.variant,
  locationId: IDS.location,
  onHand: 8,
  committed: 1,
  reserved: 0,
  available: 7,
  tracked: true,
  inventoryPolicy: 'deny',
  availableForSale: true,
  updatedAt: '2026-12-02T10:00:00.000Z',
  product: { id: IDS.product, title: 'Brass desk lamp' },
  variant: { title: 'Default', sku: 'LAMP-1' },
};

const page = <T>(data: readonly T[]) => ({
  data: [...data],
  page: { nextCursor: null, hasMore: false },
});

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
    listProducts: () => Promise.resolve(page([summaryOf(PRODUCT), summaryOf(OTHER_PRODUCT)])),
    getProduct: () => Promise.resolve(PRODUCT),
    listCollections: () => Promise.resolve(page([COLLECTION, AUTOMATED_COLLECTION])),
    getCollection: () => Promise.resolve(COLLECTION),
    listCollectionProducts: () =>
      Promise.resolve(
        page([
          {
            id: IDS.product,
            title: PRODUCT.title,
            handle: PRODUCT.handle,
            status: 'active',
            position: 1,
          },
        ]),
      ),
    listLocations: () => Promise.resolve(page([LOCATION])),
    listInventoryLevels: () => Promise.resolve(page([LEVEL])),
    listInventoryMovements: () => Promise.resolve(page([])),
    listMedia: () => Promise.resolve(page([MEDIA])),
    listBulkJobs: () => Promise.resolve(page([EXPORT_JOB, IMPORT_JOB])),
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
