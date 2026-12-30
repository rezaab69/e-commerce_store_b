// The Platform API of the console's tests: an administrator who is signed in, one store and what
// belongs to it. Every answer can be another one, per test; an operation without an answer fails.
import { ApiError } from '@sb/api-client';
import type { Entitlements } from '@sb/contracts';
import { vi } from 'vitest';
import type { z } from 'zod';

import { type Answer, type ConsoleApi, PLATFORM_ROUTES, type PlatformRole } from '../src/api.ts';

const SUFFIX = '01h455vb4pex5vsknk084sn02q';
export const IDS = {
  store: `store_${SUFFIX}`,
  organization: `org_${SUFFIX}`,
  user: `usr_${SUFFIX}`,
  visit: `imp_${SUFFIX}`,
  report: `abr_${SUFFIX}`,
  themeSubmission: `tsub_${SUFFIX}`,
  app: `app_${SUFFIX}`,
  appSubmission: `asub_${SUFFIX}`,
  announcement: `ann_${SUFFIX}`,
  theme: `thm_${SUFFIX}`,
  plan: `plan_${SUFFIX}`,
} as const;
const AT = '2026-12-20T09:00:00.000Z';

const ENTITLEMENTS: z.output<typeof Entitlements> = {
  'stores.max': 1,
  'staff.max': 5,
  'products.max': 100,
  'storage.max_bytes': 1_000_000,
  'themes.max_instances': null,
  'domains.custom': true,
  'discounts.automatic': false,
  'checkout.abandoned_recovery': false,
  'analytics.reports': false,
  'api.access': false,
  'branding.remove_badge': false,
  transaction_fee_bps: 0,
  'support.level': 'standard',
};

export function session(role: PlatformRole = 'admin'): Answer<'getConsoleSession'> {
  return {
    user: { id: IDS.user, email: 'grace@example.com', name: 'Grace', locale: 'en' },
    role,
    expiresAt: '2026-12-20T17:00:00.000Z',
  } as Answer<'getConsoleSession'>;
}

const ROW: Answer<'listConsoleStores'>['data'][number] = {
  id: IDS.store,
  handle: 'lamps',
  name: 'Northwind Lamps',
  status: 'active',
  organizationName: 'Northwind',
  planCode: 'growth',
  createdAt: AT,
};

export const STORE: Answer<'getConsoleStore'> = {
  ...ROW,
  organizationId: IDS.organization,
  organizationStatus: 'active',
  ownerEmail: 'ada@example.com',
  statusChangedAt: AT,
  suspendedBy: null,
  countryCode: 'IR',
  currencyCode: 'IRR',
  timezone: 'Asia/Tehran',
  defaultLocale: 'fa',
  launchedAt: AT,
  closedAt: null,
  deletesAt: null,
  subscription: {
    status: 'trialing',
    planCode: 'growth',
    planVersion: 2,
    interval: null,
    trialEndsAt: '2027-01-02T09:00:00.000Z',
    currentPeriodEnd: null,
  },
  invoices: [
    { number: 12, status: 'open', total: 5_000_000, currency: 'IRR', issuedAt: AT, paidAt: null },
  ],
  domains: [
    {
      hostname: 'lamps.stores.example.com',
      kind: 'free',
      isPrimary: true,
      verification: 'verified',
      certificate: 'issued',
    },
  ],
  meters: [{ entitlement: 'products.max', used: 42, limit: 100 }],
  entitlements: ENTITLEMENTS,
  overrides: [{ key: 'staff.max', value: 5, reason: 'A pilot', expiresAt: null }],
  staff: [{ userId: IDS.user, email: 'bob@example.com', name: 'Bob', role: 'manager' }],
};

const REVIEW: Answer<'takeThemeReview'> = {
  id: IDS.themeSubmission,
  slug: 'aurora',
  name: 'Aurora',
  version: '1.1.0',
  status: 'reviewing',
  note: null,
  submittedAt: AT,
  decidedAt: null,
  partner: {
    organizationId: IDS.organization,
    name: 'Studio North',
    contactEmail: 'hello@studio.example',
    websiteUrl: null,
  },
  assignedTo: null,
};

const APP_REVIEW: Answer<'takeAppReview'> = {
  id: IDS.appSubmission,
  appId: IDS.app,
  name: 'Loyalty',
  tagline: 'Points for every order',
  description: 'Shoppers collect points.\n\nFree for 100 orders a month.',
  category: 'marketing',
  installUrl: 'https://loyalty.example.com/install',
  supportEmail: 'help@example.com',
  privacyUrl: 'https://loyalty.example.com/privacy',
  permissions: ['products:read', 'orders:read'],
  eventTopics: ['order.created'],
  extensions: [
    {
      kind: 'embed',
      handle: 'chat',
      name: 'Chat',
      url: 'https://loyalty.example.com/chat',
      consent: 'none',
    },
  ],
  status: 'reviewing',
  note: null,
  submittedAt: AT,
  decidedAt: null,
  partner: REVIEW.partner,
  assignedTo: null,
};
export const APP_REVIEW_DETAIL: Answer<'getAppReview'> = {
  ...APP_REVIEW,
  listed: { ...APP_REVIEW, tagline: 'Points', permissions: ['products:read'] },
};

export const REVIEW_DETAIL: Answer<'getThemeReview'> = {
  ...REVIEW,
  previousVersion: '1.0.0',
  files: [
    { path: 'src/a.ts', text: 'export const a = 1;', change: 'same' },
    { path: 'src/b.ts', text: 'export const b = 2;', change: 'changed' },
  ],
  removedFiles: ['src/old.ts'],
};

export const REPORT: Answer<'getAbuseReport'> = {
  source: 'public',
  id: IDS.report,
  store: { id: IDS.store, name: 'Northwind Lamps', handle: 'lamps', status: 'active' },
  category: 'counterfeit',
  url: 'https://lamps.stores.example.com/products/copy',
  details: 'A copy of our lamp.',
  reporterEmail: 'brand@example.com',
  filedBy: null,
  status: 'reviewing',
  assignedTo: 'grace@example.com',
  outcome: null,
  resolution: null,
  resolvedAt: null,
  createdAt: AT,
  otherReports: 2,
};

const page = <T>(data: readonly T[]) => ({
  data: [...data],
  page: { nextCursor: null, hasMore: false },
});

export function problem(status: number, detail = ''): ApiError {
  return new ApiError(`HTTP ${String(status)}`, {
    kind: 'status',
    operationId: 'test',
    status,
    requestId: 'req_test',
    problem: {
      type: 'about:blank',
      title: 'Problem',
      status,
      code: status === 401 ? 'unauthenticated' : status === 409 ? 'conflict' : 'validation_error',
      detail,
      requestId: 'req_test',
      errors: [],
      meta: {},
    },
  });
}

type Answers = Partial<{ [K in keyof ConsoleApi]: ConsoleApi[K] }>;
export type FakeApi = ConsoleApi & {
  readonly [K in keyof ConsoleApi]: ReturnType<typeof vi.fn<ConsoleApi[K]>>;
};

const nothing = () => Promise.resolve(undefined);

const ANNOUNCEMENT = {
  id: IDS.announcement,
  tone: 'warning' as const,
  texts: { en: { title: 'Maintenance', body: 'On Friday at 02:00.' }, fa: null },
  url: null,
  startsAt: AT,
  endsAt: null,
  createdBy: 'grace@example.com',
  createdAt: AT,
};

const DEFAULTS: Answers = {
  getConsoleSession: () => Promise.resolve(session()),
  getConsoleSignInProvider: () => Promise.resolve({ provider: null }),
  signOutOfConsole: nothing,
  listConsoleStores: () => Promise.resolve({ data: [ROW] }),
  getConsoleStore: () => Promise.resolve(STORE),
  suspendConsoleStore: nothing,
  reinstateConsoleStore: nothing,
  closeConsoleStore: nothing,
  extendTrial: () => Promise.resolve({ trialEndsAt: AT }),
  setEntitlementOverride: nothing,
  removeEntitlementOverride: nothing,
  grantCredit: nothing,
  resetUserMfa: nothing,
  startImpersonation: () =>
    Promise.resolve({
      id: IDS.visit,
      url: 'https://admin.example.com/support#code',
      expiresAt: AT,
    }),
  endImpersonation: nothing,
  listConsoleOrganizations: () =>
    Promise.resolve({
      data: [
        {
          id: IDS.organization,
          name: 'Northwind',
          status: 'active',
          ownerEmail: 'ada@example.com',
          storeCount: 1,
          createdAt: AT,
        },
      ],
    }),
  getConsoleOrganization: () =>
    Promise.resolve({
      id: IDS.organization,
      name: 'Northwind',
      status: 'active',
      ownerEmail: 'ada@example.com',
      storeCount: 1,
      createdAt: AT,
      billingEmail: 'bills@example.com',
      countryCode: 'IR',
      mfaRequired: false,
      members: [{ userId: IDS.user, email: 'ada@example.com', name: 'Ada', role: 'owner' }],
      stores: [ROW],
      credits: [{ currency: 'IRR', balance: 70_000 }],
    }),
  listConsoleUsers: () =>
    Promise.resolve({
      data: [
        {
          id: IDS.user,
          email: 'ada@example.com',
          name: 'Ada',
          status: 'active',
          createdAt: AT,
          lastSignInAt: null,
        },
      ],
    }),
  getConsoleUser: () =>
    Promise.resolve({
      id: IDS.user,
      email: 'ada@example.com',
      name: 'Ada',
      status: 'active',
      createdAt: AT,
      lastSignInAt: AT,
      emailVerified: true,
      hasMfa: true,
      platformRole: null,
      sessions: 2,
      organizations: [{ id: IDS.organization, name: 'Northwind', role: 'owner' }],
      stores: [],
    }),
  listConsoleAnnouncements: () =>
    Promise.resolve({
      data: [ANNOUNCEMENT],
    }),
  listWaitlist: () =>
    Promise.resolve({
      byInvitation: true,
      waiting: 2,
      invited: 10,
      data: [
        {
          email: 'sara@example.com',
          locale: 'fa',
          askedAt: '2026-12-20T10:00:00.000Z',
          invitedAt: null,
        },
        {
          email: 'ada@example.com',
          locale: 'en',
          askedAt: '2026-12-21T10:00:00.000Z',
          invitedAt: null,
        },
      ],
    }),
  inviteFromWaitlist: () => Promise.resolve({ invited: 2 }),
  publishAnnouncement: () => Promise.resolve(ANNOUNCEMENT),
  endAnnouncement: () => Promise.resolve(ANNOUNCEMENT),
  listImpersonations: () =>
    Promise.resolve({
      data: [
        {
          id: IDS.visit,
          storeId: IDS.store,
          storeName: 'Northwind Lamps',
          staffEmail: 'grace@example.com',
          reason: 'The menu is gone',
          elevated: false,
          createdAt: AT,
          expiresAt: '2099-01-01T00:00:00.000Z',
          endedAt: null,
        },
      ],
    }),
  listAbuseReports: () => Promise.resolve(page([REPORT])),
  getAbuseReport: () => Promise.resolve(REPORT),
  fileAbuseReport: () => Promise.resolve(REPORT),
  takeAbuseReport: () => Promise.resolve(REPORT),
  resolveAbuseReport: () => Promise.resolve(REPORT),
  listAppReviews: () => Promise.resolve(page([APP_REVIEW])),
  getAppReview: () => Promise.resolve(APP_REVIEW_DETAIL),
  takeAppReview: () => Promise.resolve(APP_REVIEW),
  decideAppReview: () => Promise.resolve({ ...APP_REVIEW, status: 'accepted' }),
  takeDownApp: () => Promise.resolve({ ...APP_REVIEW, status: 'withdrawn' }),
  listThemeReviews: () => Promise.resolve(page([REVIEW])),
  getThemeReview: () => Promise.resolve(REVIEW_DETAIL),
  takeThemeReview: () => Promise.resolve(REVIEW),
  decideThemeReview: () => Promise.resolve({ ...REVIEW, status: 'accepted' }),
  listConsoleThemes: () =>
    Promise.resolve({
      data: [
        {
          id: IDS.theme,
          slug: 'atelier',
          name: 'Atelier',
          author: 'StoreBuilder',
          status: 'available',
          versions: [
            { version: '1.1.0', status: 'released', releasedAt: AT },
            { version: '1.0.0', status: 'withdrawn', releasedAt: AT },
          ],
        },
      ],
    }),
  setThemeStatus: nothing,
  setThemeVersionStatus: nothing,
  listConsoleFlags: () =>
    Promise.resolve({
      data: [
        {
          key: 'new.checkout',
          description: 'The new checkout',
          enabled: true,
          rules: { percentage: 10, stores: [IDS.store] },
          isBroken: false,
          updatedAt: AT,
        },
      ],
    }),
  setConsoleFlag: () =>
    Promise.resolve({
      key: 'new.checkout',
      description: 'x',
      enabled: true,
      rules: null,
      isBroken: false,
      updatedAt: AT,
    }),
  removeConsoleFlag: nothing,
  listConsolePlans: () => Promise.resolve({ data: [PLAN] }),
  publishConsolePlan: () => Promise.resolve(PLAN),
  setPlanVisibility: () => Promise.resolve(PLAN),
  listPlatformStaff: () =>
    Promise.resolve({
      data: [
        {
          userId: IDS.user,
          email: 'grace@example.com',
          name: 'Grace',
          role: 'admin',
          isActive: true,
          hasMfa: true,
          updatedAt: AT,
        },
      ],
    }),
  listPlatformAuditLog: () =>
    Promise.resolve(
      page([
        {
          id: `aud_${SUFFIX}`,
          occurredAt: AT,
          actorType: 'staff',
          actorEmail: 'grace@example.com',
          action: 'store.suspended',
          resourceId: IDS.store,
          storeId: IDS.store,
          summary: { reason: 'Fraud', count: 2 },
          ip: '192.0.2.1',
        },
      ]),
    ),
  getPlatformMetrics: () =>
    Promise.resolve({
      updatedAt: AT,
      series: [
        {
          metric: 'orders.placed',
          currency: null,
          points: [
            { day: '2026-12-19', value: 3 },
            { day: '2026-12-20', value: 4 },
          ],
        },
        {
          metric: 'stores.active',
          currency: null,
          points: [
            { day: '2026-12-19', value: 9 },
            { day: '2026-12-20', value: 11 },
          ],
        },
        {
          metric: 'orders.value',
          currency: 'IRR',
          points: [{ day: '2026-12-19', value: 900_000 }],
        },
      ],
    }),
};

const PLAN: Answer<'publishConsolePlan'> = {
  id: IDS.plan,
  code: 'growth',
  name: 'Growth',
  version: 2,
  currency: 'IRR',
  priceMonthly: 5_000_000,
  priceAnnual: 50_000_000,
  entitlements: ENTITLEMENTS,
  visibility: 'public',
  createdAt: AT,
};

export function fakeApi(answers: Answers = {}): FakeApi {
  const all: Answers = { ...DEFAULTS, ...answers };
  return Object.fromEntries(
    PLATFORM_ROUTES.map(({ operationId }) => [
      operationId,
      vi.fn(all[operationId] ?? (() => Promise.reject(new Error(`No answer for ${operationId}`)))),
    ]),
    // Verified boundary: an operation for every route, which is what the client has.
  ) as unknown as FakeApi;
}
