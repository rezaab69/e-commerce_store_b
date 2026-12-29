// The platform console against PostgreSQL and Valkey (Verify of P7-WP4; journey J10 through the
// API; security §13). Every route of the Platform API is discovered from the contracts: each refuses
// everybody who is not staff and every role it does not name, and each writes what was done, or
// looked at, into the platform's audit log. A visit to a store sees that store alone, changes
// nothing unless it was elevated, never reaches what is excluded, and is told to the merchant.
import { randomUUID } from 'node:crypto';

import {
  changesSomething,
  CONSOLE_COOKIE,
  type Permission,
  PLATFORM_ROLES,
  type PlatformRole,
  ROUTE_CONTRACTS,
  type RouteContract,
  storeScopeOf,
  SUPPORT_EXCLUDED_PERMISSIONS,
} from '@sb/contracts';
import {
  createUuidV7Generator,
  decodeTypeId,
  encodeTypeId,
  ID_PREFIXES,
  systemClock,
} from '@sb/core';
import { createSystemDatabase } from '@sb/db/system';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import {
  type Harness,
  type Merchant,
  type Person,
  startHarness,
} from '../../../test/api-harness.ts';
import {
  cookieIn,
  protectedAccount as accountWithCode,
  signInToConsole,
  type StaffMember,
  staffMember as newStaffMember,
} from '../../../test/console-staff.ts';
import { StaffAdmin } from '../../modules/platform/application/staff-admin.ts';
import { PlatformMetricsProcessor } from '../platform-metrics.ts';
import { SystemStaffRepository } from '../staff-repository.ts';

type Reply = Awaited<ReturnType<Harness['call']>>;

const { database } = inject('testServices');
const system = new pg.Pool({ connectionString: database.system });
const systemDatabase = createSystemDatabase({
  url: database.system,
  applicationName: 'console-test',
  maxConnections: 1,
  onIdleError: () => undefined,
});

let harness: Harness;
let staff: Readonly<Record<PlatformRole, StaffMember>>;
let merchant: Merchant;
let other: Merchant;

const uuidOf = (prefix: 'usr' | 'store' | 'org' | 'tsub', id: string): string => {
  const decoded = decodeTypeId(prefix, id);
  if (!decoded.ok) throw new Error(`not an id: ${id}`);
  return decoded.value;
};

const signIn = (person: Pick<Person, 'email' | 'password'>) => signInToConsole(harness, person);
const protectedAccount = (label: string) => accountWithCode(harness, label);
const staffMember = (role: PlatformRole) => newStaffMember(harness, system, role);

const as =
  (role: PlatformRole) =>
  (method: string, path: string, body?: unknown): Promise<Reply> =>
    harness.call(method, `/platform/v1${path}`, {
      cookie: staff[role].console,
      ...(body === undefined ? {} : { body }),
    });

const admin = (method: string, path: string, body?: unknown) => as('admin')(method, path, body);

beforeAll(async () => {
  harness = await startHarness();
  merchant = await harness.merchantWithStore('visited');
  other = await harness.merchantWithStore('unvisited');
  const members = {} as Record<PlatformRole, StaffMember>;
  for (const role of PLATFORM_ROLES) members[role] = await staffMember(role);
  staff = members;
  // The registry of themes is written with the first theme that is asked for.
  await harness.call('GET', `/admin/v1/stores/${merchant.storeId}/themes/catalog`, {
    cookie: merchant.cookie,
  });
}, 120_000);

afterAll(async () => {
  // The other files share the database, and count its plans.
  await system.query(`delete from platform.plans where code = 'console-plan'`);
  await harness.close();
  await system.end();
  await systemDatabase.close();
});

beforeEach(async () => {
  await harness.resetRateLimits();
});

const CONSOLE_ROUTES: readonly RouteContract[] = ROUTE_CONTRACTS.filter(
  ({ staff: roles }) => roles !== undefined,
);

const STORE_ROUTES: readonly RouteContract[] = ROUTE_CONTRACTS.filter(
  (route) => storeScopeOf(route) === 'store-path',
);

const reason = 'Asked for by the merchant';

async function filed(): Promise<string> {
  const reply = await admin('POST', '/abuse-reports', {
    category: 'fraud',
    url: `http://${merchant.handle}.${harness.env.STORES_DOMAIN}/products/lamp`,
    details: 'Sells what it does not have.',
  });
  expect(reply.status, reply.text).toBe(201);
  return String(reply.body.id);
}

/** An app of the partner of `merchant` that waits for its review, or is `status` already. */
async function submittedApp(
  status = 'waiting',
): Promise<{ readonly appId: string; readonly id: string }> {
  const ids = createUuidV7Generator({ clock: systemClock });
  const [appId, id] = [ids.next(), ids.next()];
  await system.query(
    `insert into platform.apps
       (id, organization_id, kind, name, permissions, redirect_urls, event_topics,
        secret_encrypted, secret_key_id, secret_hint, created_by, created_at, updated_at)
     values ($1, $2, 'partner', 'Loyalty', '{products:read}', '{https://app.example.com/}', '{}',
             '\\x00', 'none', 'abcd', $3, now(), now())`,
    [appId, uuidOf('org', merchant.organizationId), uuidOf('usr', merchant.userId)],
  );
  await submitAgain(appId, id, status);
  return { appId, id: encodeTypeId(ID_PREFIXES.appSubmission, id) };
}

const submitAgain = (appId: string, id: string, status: string) =>
  system.query(
    `insert into platform.app_submissions
       (id, organization_id, app_id, name, tagline, description, category, install_url,
        support_email, privacy_url, permissions, event_topics, status, note, decided_at,
        created_at, updated_at)
     select $1, organization_id, id, name, 'Points for orders',
            'Shoppers collect points with every order and pay with them later.', 'marketing',
            'https://app.example.com/install', 'help@example.com', 'https://app.example.com/privacy',
            permissions, event_topics, $3, case when $3 = 'accepted' then 'Listed.' end,
            case when $3 = 'accepted' then now() end, now(), now()
     from platform.apps where id = $2`,
    [id, appId, status],
  );

/** A theme that waits for its review, as the partner of `merchant` would have sent it. */
async function submittedTheme(): Promise<string> {
  const id = createUuidV7Generator({ clock: systemClock }).next();
  await system.query(
    `insert into platform.theme_submissions
       (id, organization_id, slug, name, version, manifest, files, status, created_at, updated_at)
     values ($1, $2, $3, 'Aurora', '1.0.0', '{}', '{"src/theme.tsx":"code"}', 'waiting', now(), now())`,
    [id, uuidOf('org', merchant.organizationId), `aurora-${id}`],
  );
  return encodeTypeId(ID_PREFIXES.themeSubmission, id);
}

async function announced(change: Readonly<Record<string, unknown>> = {}): Promise<string> {
  const reply = await admin('POST', '/announcements', {
    tone: 'info',
    texts: {
      en: { title: 'Maintenance', body: 'On Friday at 02:00.' },
      fa: { title: 'نگهداری', body: 'جمعه ساعت ۲.' },
    },
    ...change,
  });
  expect(reply.status, reply.text).toBe(201);
  return String(reply.body.id);
}

async function visit(
  role: PlatformRole = 'admin',
  options: { readonly elevated?: boolean; readonly storeId?: string } = {},
): Promise<{ readonly id: string; readonly code: string }> {
  const { elevated = false, storeId = merchant.storeId } = options;
  const reply = await as(role)('POST', '/impersonations', { storeId, reason, elevated });
  expect(reply.status, reply.text).toBe(201);
  const url = new URL(String(reply.body.url));
  expect(`${url.origin}${url.pathname}`).toBe(`${harness.env.ADMIN_URL}/support`);
  return { id: String(reply.body.id), code: url.hash.slice(1) };
}

/** The admin's session of a visit. */
async function entered(
  ...asked: Parameters<typeof visit>
): Promise<{ id: string; cookie: string }> {
  const { code, id } = await visit(...asked);
  const reply = await harness.call('POST', '/auth/v1/support-session', { body: { code } });
  expect(reply.status, reply.text).toBe(200);
  return { id, cookie: cookieIn(reply, '__Host-sb_session') };
}

async function aTheme(): Promise<{ id: string; slug: string; version: string }> {
  const { body } = await admin('GET', '/themes');
  const themes = body.data as { id: string; slug: string; versions: { version: string }[] }[];
  const theme = themes.find(({ slug }) => slug === 'bazaar');
  if (theme?.versions[0] === undefined) throw new Error('no theme bazaar');
  return { ...theme, version: theme.versions[0].version };
}

async function aPlan(): Promise<Record<string, unknown>> {
  const { body } = await admin('GET', '/plans');
  const plan = (body.data as Record<string, unknown>[]).find(({ code }) => code === 'pro');
  if (plan === undefined) throw new Error('no plan pro');
  return plan;
}

async function freshStore(): Promise<Merchant> {
  return harness.merchantWithStore('fresh');
}

/** One successful call of every route, by an admin, who may call them all. */
const SCENARIOS: Readonly<Record<string, () => Promise<Reply>>> = {
  listConsoleOrganizations: () => admin('GET', `/organizations?q=${merchant.organizationId}`),
  getConsoleOrganization: () => admin('GET', `/organizations/${merchant.organizationId}`),
  grantCredit: () =>
    admin('POST', `/organizations/${merchant.organizationId}/credits`, {
      requestId: randomUUID(),
      amount: 5_000,
      currency: 'IRR',
      reason,
    }),
  listConsoleStores: () => admin('GET', `/stores?q=${merchant.handle}`),
  getConsoleStore: () => admin('GET', `/stores/${merchant.storeId}`),
  suspendConsoleStore: async () =>
    admin('POST', `/stores/${(await freshStore()).storeId}/actions/suspend`, { reason }),
  reinstateConsoleStore: async () => {
    const { storeId } = await freshStore();
    await admin('POST', `/stores/${storeId}/actions/suspend`, { reason });
    return admin('POST', `/stores/${storeId}/actions/reinstate`, { reason });
  },
  closeConsoleStore: async () =>
    admin('POST', `/stores/${(await freshStore()).storeId}/actions/close`, { reason }),
  extendTrial: () =>
    admin('POST', `/stores/${merchant.storeId}/actions/extend-trial`, { days: 7, reason }),
  setEntitlementOverride: () =>
    admin('PUT', `/stores/${merchant.storeId}/overrides/products.max`, { value: 7, reason }),
  removeEntitlementOverride: async () => {
    const path = `/stores/${merchant.storeId}/overrides/products.max`;
    await admin('PUT', path, { value: 7, reason });
    return admin('POST', `${path}/remove`, { reason });
  },
  listConsoleUsers: () => admin('GET', `/users?q=${encodeURIComponent(merchant.email)}`),
  getConsoleUser: () => admin('GET', `/users/${merchant.userId}`),
  resetUserMfa: async () => {
    const { userId } = await protectedAccount('locked-out');
    return admin('POST', `/users/${userId}/actions/reset-mfa`, { reason });
  },
  listConsoleAnnouncements: () => admin('GET', '/announcements'),
  publishAnnouncement: () =>
    admin('POST', '/announcements', {
      tone: 'info',
      texts: { en: { title: 'Hello', body: 'To everybody.' } },
    }),
  endAnnouncement: async () => admin('POST', `/announcements/${await announced()}/end`),
  listImpersonations: () => admin('GET', '/impersonations'),
  startImpersonation: () => admin('POST', '/impersonations', { storeId: merchant.storeId, reason }),
  endImpersonation: async () => admin('POST', `/impersonations/${(await visit()).id}/end`),
  listAbuseReports: () => admin('GET', '/abuse-reports'),
  getAbuseReport: async () => admin('GET', `/abuse-reports/${await filed()}`),
  fileAbuseReport: () =>
    admin('POST', '/abuse-reports', {
      category: 'spam',
      url: 'https://elsewhere.example/page',
      details: 'Not one of ours.',
    }),
  takeAbuseReport: async () => admin('POST', `/abuse-reports/${await filed()}/actions/take`),
  resolveAbuseReport: async () =>
    admin('POST', `/abuse-reports/${await filed()}/actions/resolve`, {
      outcome: 'dismissed',
      reason,
    }),
  listAppReviews: () => admin('GET', '/app-submissions'),
  getAppReview: async () => admin('GET', `/app-submissions/${(await submittedApp()).id}`),
  takeAppReview: async () =>
    admin('POST', `/app-submissions/${(await submittedApp()).id}/actions/take`),
  decideAppReview: async () =>
    admin('POST', `/app-submissions/${(await submittedApp()).id}/actions/decide`, {
      outcome: 'returned',
      note: 'Say what it costs.',
    }),
  takeDownApp: async () =>
    admin('POST', `/app-submissions/${(await submittedApp('accepted')).id}/actions/take-down`, {
      note: 'The page is gone.',
    }),
  listThemeReviews: () => admin('GET', '/theme-submissions'),
  getThemeReview: async () => admin('GET', `/theme-submissions/${await submittedTheme()}`),
  takeThemeReview: async () =>
    admin('POST', `/theme-submissions/${await submittedTheme()}/actions/take`),
  decideThemeReview: async () =>
    admin('POST', `/theme-submissions/${await submittedTheme()}/actions/decide`, {
      outcome: 'returned',
      note: 'src/theme.tsx: name the button.',
    }),
  listConsoleThemes: () => admin('GET', '/themes'),
  setThemeStatus: async () =>
    admin('PATCH', `/themes/${(await aTheme()).id}`, { status: 'available', reason }),
  setThemeVersionStatus: async () => {
    const { id, version } = await aTheme();
    return admin('PATCH', `/themes/${id}/versions/${version}`, { status: 'released', reason });
  },
  listWaitlist: () => admin('GET', '/waitlist'),
  inviteFromWaitlist: () =>
    admin('POST', '/waitlist/invitations', { email: 'invited@example.test' }),
  listConsoleFlags: () => admin('GET', '/flags'),
  setConsoleFlag: () =>
    admin('PUT', '/flags/console.test', {
      description: 'For the test',
      enabled: true,
      rules: { stores: [merchant.storeId], percentage: 10 },
    }),
  removeConsoleFlag: async () => {
    await admin('PUT', '/flags/console.gone', { description: 'x', enabled: false, rules: null });
    return admin('DELETE', '/flags/console.gone');
  },
  listConsolePlans: () => admin('GET', '/plans'),
  publishConsolePlan: async () => {
    const like = await aPlan();
    const fields = ['name', 'currency', 'priceMonthly', 'priceAnnual', 'entitlements'];
    return admin('POST', '/plans', {
      ...Object.fromEntries(fields.map((field) => [field, like[field]])),
      code: 'console-plan',
      visibility: 'hidden',
    });
  },
  setPlanVisibility: async () => {
    const { id, visibility } = await aPlan();
    return admin('PATCH', `/plans/${String(id)}`, { visibility });
  },
  listPlatformStaff: () => admin('GET', '/staff'),
  listPlatformAuditLog: () => admin('GET', '/audit-log'),
  getPlatformMetrics: () => admin('GET', '/metrics'),
};

async function entriesOf(requestId: string) {
  const { rows } = await system.query<{ action: string; actor_type: string; actor_id: string }>(
    `select action, actor_type, actor_id from platform.audit_logs where request_id = $1`,
    [requestId],
  );
  return rows;
}

describe('every action in the audit log (Verify of P7-WP4)', () => {
  const exercised = new Set<string>();

  it.each(CONSOLE_ROUTES.map((route) => [route.operationId, route] as const))(
    '%s says who did it',
    async (operationId, route) => {
      const scenario = SCENARIOS[operationId];
      if (scenario === undefined) throw new Error(`${operationId} has no scenario`);

      const reply = await scenario();

      expect(reply.status, reply.text).toBe(route.successStatus);
      const [entry, ...more] = await entriesOf(reply.requestId);
      expect(more).toEqual([]);
      // A flag that is new is `created`; the contract names what happens as a rule.
      const action = operationId === 'setConsoleFlag' ? 'feature_flag.created' : route.audit;
      expect(entry).toEqual({
        action,
        actor_type: 'staff',
        actor_id: staff.admin.userUuid,
      });
      exercised.add(operationId);
    },
  );

  it('has a scenario for every route (completeness gate)', () => {
    expect([...exercised].sort()).toEqual(
      CONSOLE_ROUTES.map(({ operationId }) => operationId).sort(),
    );
    expect(Object.keys(SCENARIOS).sort()).toEqual([...exercised].sort());
  });
});

describe('the review of a partner’s theme (P8.4.4)', () => {
  it('is decided once, and shows what changed since the version accepted before', async () => {
    const first = await submittedTheme();
    const path = `/theme-submissions/${first}`;
    const taken = await as('trust_safety')('POST', `${path}/actions/take`);
    expect(taken.body).toMatchObject({
      status: 'reviewing',
      assignedTo: staff.trust_safety.email,
    });
    const decision = { outcome: 'accepted', note: 'Well done.' };
    const accepted = await admin('POST', `${path}/actions/decide`, decision);
    expect(accepted.body).toMatchObject({ status: 'accepted', note: 'Well done.' });
    expect((await admin('POST', `${path}/actions/decide`, decision)).status).toBe(409);
    expect((await admin('POST', `${path}/actions/take`)).status).toBe(409);

    const next = createUuidV7Generator({ clock: systemClock }).next();
    await system.query(
      `insert into platform.theme_submissions
         (id, organization_id, slug, name, version, manifest, files, status, created_at, updated_at)
       select $1, organization_id, slug, name, '1.1.0', manifest,
              '{"src/theme.tsx":"more","src/new.ts":""}', 'waiting', now(), now()
       from platform.theme_submissions where id = $2`,
      [next, uuidOf('tsub', first)],
    );
    const review = await admin(
      'GET',
      `/theme-submissions/${encodeTypeId(ID_PREFIXES.themeSubmission, next)}`,
    );
    expect(review.body).toMatchObject({
      previousVersion: '1.0.0',
      files: [
        { path: 'src/new.ts', change: 'added' },
        { path: 'src/theme.tsx', text: 'more', change: 'changed' },
      ],
      removedFiles: [],
    });
  });
});

describe('apps under review (P8.5.2; ADR-029)', () => {
  const statuses = async (appId: string): Promise<readonly string[]> => {
    const { rows } = await system.query<{ status: string }>(
      'select status from platform.app_submissions where app_id = $1 order by created_at, id',
      [appId],
    );
    return rows.map(({ status }) => status);
  };

  it('takes, accepts, and puts the newer in place of the listing', async () => {
    const { appId, id } = await submittedApp();
    const path = `/app-submissions/${id}`;
    const waiting = await admin('GET', '/app-submissions');
    expect((waiting.body.data as { id: string }[]).map((one) => one.id)).toContain(id);
    expect((await as('trust_safety')('POST', `${path}/actions/take`)).body).toMatchObject({
      status: 'reviewing',
      assignedTo: staff.trust_safety.email,
    });
    const decision = { outcome: 'accepted', note: 'Well done.' };
    expect((await admin('POST', `${path}/actions/decide`, decision)).body).toMatchObject({
      status: 'accepted',
      note: 'Well done.',
    });
    expect((await admin('POST', `${path}/actions/decide`, decision)).status).toBe(409);
    expect((await admin('POST', `${path}/actions/take`)).status).toBe(409);

    const next = createUuidV7Generator({ clock: systemClock }).next();
    await submitAgain(appId, next, 'waiting');
    const newer = `/app-submissions/${encodeTypeId(ID_PREFIXES.appSubmission, next)}`;
    expect((await admin('GET', newer)).body).toMatchObject({
      listed: { tagline: 'Points for orders' },
    });
    await admin('POST', `${newer}/actions/decide`, { ...decision, outcome: 'returned' });
    expect(await statuses(appId)).toEqual(['accepted', 'returned']);
    // What was sent back is not decided again; what the marketplace shows stays.
    const late = await admin('POST', `${newer}/actions/decide`, decision);
    expect(late.status).toBe(409);
    expect(await statuses(appId)).toEqual(['accepted', 'returned']);

    const third = createUuidV7Generator({ clock: systemClock }).next();
    await submitAgain(appId, third, 'waiting');
    const last = `/app-submissions/${encodeTypeId(ID_PREFIXES.appSubmission, third)}`;
    await admin('POST', `${last}/actions/decide`, decision);
    expect(await statuses(appId)).toEqual(['replaced', 'returned', 'accepted']);
  });

  it('takes a listing down, and ends the app only when asked to', async () => {
    const gone = async (appId: string) => {
      const { rows } = await system.query<{ gone: boolean }>(
        'select deleted_at is not null as gone from platform.apps where id = $1',
        [appId],
      );
      return rows[0]?.gone;
    };
    const kept = await submittedApp('accepted');
    const down = await admin('POST', `/app-submissions/${kept.id}/actions/take-down`, {
      note: 'The page is gone.',
    });
    expect(down.body).toMatchObject({ status: 'withdrawn', note: 'The page is gone.' });
    expect(await gone(kept.appId)).toBe(false);
    const again = await admin('POST', `/app-submissions/${kept.id}/actions/take-down`, {
      note: 'The page is gone.',
    });
    expect(again.status).toBe(409);

    const bad = await submittedApp('accepted');
    await admin('POST', `/app-submissions/${bad.id}/actions/take-down`, {
      note: 'It sold the addresses of shoppers.',
      stop: true,
    });
    expect(await gone(bad.appId)).toBe(true);
  });
});

describe('who may call what (security §13)', () => {
  /** The route's path with identifiers of the right form, of nothing that exists. */
  const pathOf = ({ path }: RouteContract): string => {
    const id = '0193c0a0-0000-7000-8000-000000000000' as Parameters<typeof encodeTypeId>[1];
    const values: Readonly<Record<string, string>> = {
      orgId: encodeTypeId(ID_PREFIXES.organization, id),
      storeId: encodeTypeId(ID_PREFIXES.store, id),
      userId: encodeTypeId(ID_PREFIXES.user, id),
      impersonationId: encodeTypeId(ID_PREFIXES.impersonation, id),
      reportId: encodeTypeId(ID_PREFIXES.abuseReport, id),
      submissionId: encodeTypeId(ID_PREFIXES.themeSubmission, id),
      themeId: encodeTypeId(ID_PREFIXES.theme, id),
      planId: encodeTypeId(ID_PREFIXES.plan, id),
      version: '1.0.0',
      key: 'some.key',
    };
    return path.replaceAll(/\{([^}]+)\}/g, (_, name: string) => values[name] ?? `no-${name}`);
  };
  const body = (route: RouteContract) =>
    route.method === 'GET' || route.method === 'DELETE' ? {} : { body: {} };

  it.each(CONSOLE_ROUTES.map((route) => [route.operationId, route] as const))(
    '%s refuses strangers, merchants and the roles it does not name',
    async (_, route) => {
      await harness.resetRateLimits();
      const path = pathOf(route);
      const anonymous = await harness.call(route.method, path, body(route));
      expect(anonymous.status).toBe(401);
      // The session of the admin is nobody's here, though its owner is an admin of the platform.
      const merchantly = await harness.call(route.method, path, {
        ...body(route),
        cookie: staff.admin.cookie,
      });
      expect(merchantly.status).toBe(401);
      for (const role of PLATFORM_ROLES) {
        const reply = await harness.call(route.method, path, {
          ...body(route),
          cookie: staff[role].console,
        });
        if (route.staff?.includes(role) === true) expect(reply.status).not.toBe(403);
        else expect(reply.status).toBe(403);
      }
    },
  );

  it('takes the password and then the code, and opens nothing in between', async () => {
    const { email, password } = staff.support;
    await harness.resetAttempts();
    const pending = cookieIn(await signIn({ email, password }), CONSOLE_COOKIE);
    const asked = await harness.call('GET', '/platform/v1/stores', { cookie: pending });
    expect(asked.status).toBe(401);
    const wrong = await harness.call('POST', '/platform/v1/session/code', {
      cookie: pending,
      body: { code: '000000' },
    });
    expect(wrong.status).toBe(422);
  });

  it('answers a merchant, and staff without a second factor, like a wrong password', async () => {
    const plain = await harness.merchantWithStore('plain-staff');
    await system.query(
      `insert into platform.platform_staff (user_id, role, is_active, created_at, updated_at)
       values ($1, 'admin', true, now(), now())`,
      [uuidOf('usr', plain.userId)],
    );
    const secured = await protectedAccount('secured-merchant');
    await harness.resetAttempts();
    const answers = [
      await signIn({ email: staff.admin.email, password: 'not the right password' }),
      await signIn(plain),
      await signIn(secured),
    ];
    for (const answer of answers) {
      expect(answer.status).toBe(401);
      expect(answer.body.code).toBe(answers[0]?.body.code);
      expect(answer.body.detail).toBe(answers[0]?.body.detail);
      expect(answer.headers.getSetCookie()).toEqual([]);
    }
  });

  it('takes changes from the console’s own address alone', async () => {
    const path = `/platform/v1/stores/${merchant.storeId}/actions/suspend`;
    const refused = await harness.call('POST', path, {
      cookie: staff.admin.console,
      headers: { origin: harness.env.ADMIN_URL },
      body: { reason },
    });
    expect(refused.status).toBe(403);
    const crossed = await harness.call('PATCH', `/admin/v1/stores/${merchant.storeId}`, {
      cookie: merchant.cookie,
      headers: { origin: harness.env.CONSOLE_URL ?? '' },
      body: { name: 'Mine now' },
    });
    expect(crossed.status).toBe(403);
  });

  it('signs out', async () => {
    const { console: cookie } = await staffMember('finance');
    expect((await harness.call('GET', '/platform/v1/session', { cookie })).status).toBe(200);
    expect((await harness.call('DELETE', '/platform/v1/session', { cookie })).status).toBe(204);
    expect((await harness.call('GET', '/platform/v1/session', { cookie })).status).toBe(401);
  });
});

describe('a visit to a store (PLT-002; journey J10)', () => {
  const inStore = (cookie: string, method: string, path: string, body?: unknown) =>
    harness.call(method, `/admin/v1/stores/${merchant.storeId}${path}`, {
      cookie,
      ...(body === undefined ? {} : { body }),
    });

  /** The status of a route of the merchant's store, asked for things that do not exist. */
  async function asked(cookie: string, route: RouteContract): Promise<number> {
    const path = route.path
      .replace('{storeId}', merchant.storeId)
      .replaceAll(/\{[^}]+\}/g, 'nothing');
    await harness.resetRateLimits();
    const reply = await harness.call(route.method, path, {
      cookie,
      ...(route.method === 'GET' || route.method === 'DELETE' ? {} : { body: {} }),
    });
    return reply.status;
  }

  it('sees the store, changes nothing, and is told to the merchant', async () => {
    const { cookie, id } = await entered('support');

    const me = await harness.call('GET', '/admin/v1/me', { cookie });
    expect(me.body).toMatchObject({
      support: { storeId: merchant.storeId, elevated: false },
      organizations: [],
      stores: [{ id: merchant.storeId }],
    });
    expect((await inStore(cookie, 'GET', '')).status).toBe(200);
    expect((await inStore(cookie, 'GET', '/products')).status).toBe(200);
    for (const route of STORE_ROUTES) {
      if (changesSomething(route)) expect(await asked(cookie, route), route.operationId).toBe(403);
    }
    const change = await inStore(cookie, 'PATCH', '', { name: 'Renamed' });
    expect(change.status).toBe(403);
    expect(change.body.meta).toMatchObject({ reason: 'support_read_only' });
    // Another store, and whatever is the account's or the merchant's alone.
    const next = `/admin/v1/stores/${other.storeId}`;
    expect((await harness.call('GET', next, { cookie })).status).toBe(404);
    expect((await harness.call('GET', '/admin/v1/stores', { cookie })).status).toBe(401);
    expect((await harness.call('GET', '/auth/v1/security', { cookie })).status).toBe(401);

    const log = await inStore(merchant.cookie, 'GET', '/audit-log?area=support_access');
    expect((log.body.data as unknown[])[0]).toMatchObject({
      action: 'support_access.started',
      actor: { type: 'staff', id: null, name: null, email: null },
      summary: { purpose: reason, elevated: false },
      ip: null,
    });
    expect(log.text).not.toContain(staff.support.email);

    // Its own visits, and nobody else's, for support; both for an admin.
    const mine = await as('support')('GET', '/impersonations');
    const emails = (mine.body.data as { staffEmail: string }[]).map(({ staffEmail }) => staffEmail);
    expect(new Set(emails)).toEqual(new Set([staff.support.email]));

    expect((await as('support')('POST', `/impersonations/${id}/end`)).status).toBe(204);
    expect((await harness.call('GET', '/admin/v1/me', { cookie })).status).toBe(401);
    const after = await inStore(merchant.cookie, 'GET', '/audit-log?area=support_access');
    expect((after.body.data as { action: string }[])[0]?.action).toBe('support_access.ended');
  });

  it('never reaches the plan, payment credentials, staff or exports, though elevated', async () => {
    const { cookie } = await entered('admin', { elevated: true });
    for (const route of STORE_ROUTES) {
      if (
        route.stepUp !== true &&
        !SUPPORT_EXCLUDED_PERMISSIONS.has(route.permission as Permission)
      ) {
        continue;
      }
      expect(await asked(cookie, route), route.operationId).toBe(403);
    }

    const page = await inStore(cookie, 'POST', '/pages', { title: 'Written by support' });
    expect(page.status, page.text).toBe(201);
    const { rows } = await system.query(
      `select actor_type, actor_id from tenant.audit_logs where request_id = $1`,
      [page.requestId],
    );
    expect(rows).toEqual([{ actor_type: 'staff', actor_id: staff.admin.userUuid }]);
  });

  it('is elevated by admins alone, opens once, and ends with the role', async () => {
    const refused = await as('support')('POST', '/impersonations', {
      storeId: merchant.storeId,
      reason,
      elevated: true,
    });
    expect(refused.status).toBe(403);

    const { code } = await visit();
    const [one, two] = await Promise.all([
      harness.call('POST', '/auth/v1/support-session', { body: { code } }),
      harness.call('POST', '/auth/v1/support-session', { body: { code } }),
    ]);
    expect([one.status, two.status].sort()).toEqual([200, 401]);

    const leaver = await staffMember('support');
    const begun = await harness.call('POST', '/platform/v1/impersonations', {
      cookie: leaver.console,
      body: { storeId: merchant.storeId, reason },
    });
    const opened = await harness.call('POST', '/auth/v1/support-session', {
      body: { code: new URL(String(begun.body.url)).hash.slice(1) },
    });
    const cookie = cookieIn(opened, '__Host-sb_session');
    expect((await harness.call('GET', '/admin/v1/me', { cookie })).status).toBe(200);
    const revoked = await new StaffAdmin(
      new SystemStaffRepository(systemDatabase.db),
      systemClock,
      () => Promise.resolve(),
    ).revoke({ email: leaver.email, operator: 'ops' });
    expect(revoked.ok).toBe(true);
    expect((await harness.call('GET', '/admin/v1/me', { cookie })).status).toBe(401);
    const locked = await harness.call('GET', '/platform/v1/stores', { cookie: leaver.console });
    expect(locked.status).toBe(401);
  });
});

describe('what staff do to a store (PLT-003, PLT-004)', () => {
  const storeOf = async (storeId: string) => (await admin('GET', `/stores/${storeId}`)).body;

  it('suspends and reinstates it, with the reason kept from the merchant', async () => {
    const store = await freshStore();
    const asked = await as('trust_safety')('POST', `/stores/${store.storeId}/actions/suspend`, {
      reason: 'Counterfeit goods',
    });
    expect(asked.status, asked.text).toBe(204);
    expect(await storeOf(store.storeId)).toMatchObject({
      status: 'suspended',
      suspendedBy: 'platform',
    });
    const log = await harness.call(
      'GET',
      `/admin/v1/stores/${store.storeId}/audit-log?area=store`,
      { cookie: store.cookie },
    );
    expect(log.text).toContain('store.suspended');
    expect(log.text).not.toContain('Counterfeit goods');

    const back = await as('trust_safety')('POST', `/stores/${store.storeId}/actions/reinstate`, {
      reason,
    });
    expect(back.status, back.text).toBe(204);
    expect(await storeOf(store.storeId)).toMatchObject({ status: 'active', suspendedBy: null });
    const again = await admin('POST', `/stores/${store.storeId}/actions/reinstate`, { reason });
    expect(again.status).toBe(409);
  });

  it('extends a trial from its end, and from now when it is over', async () => {
    const store = await freshStore();
    const before = await storeOf(store.storeId);
    const { trialEndsAt } = before.subscription as { trialEndsAt: string };
    const longer = await as('finance')('POST', `/stores/${store.storeId}/actions/extend-trial`, {
      days: 10,
      reason,
    });
    expect(longer.body.trialEndsAt).toBe(
      new Date(new Date(trialEndsAt).getTime() + 10 * 86_400_000).toISOString(),
    );
    await system.query(
      `update platform.subscriptions set status = 'canceled', trial_ends_at = now() - interval '9 days'
        where store_id = $1`,
      [store.storeUuid],
    );
    const now = systemClock.now().getTime();
    const revived = await as('finance')('POST', `/stores/${store.storeId}/actions/extend-trial`, {
      days: 3,
      reason,
    });
    const end = new Date(String(revived.body.trialEndsAt)).getTime();
    expect(Math.abs(end - now - 3 * 86_400_000)).toBeLessThan(60_000);
    expect(await storeOf(store.storeId)).toMatchObject({ subscription: { status: 'trialing' } });
  });

  it('overrides an entitlement at once, and refuses a value it cannot have', async () => {
    const path = `/stores/${other.storeId}/overrides/products.max`;
    expect((await as('finance')('PUT', path, { value: 0, reason })).status).toBe(204);
    const refused = await harness.call('POST', `/admin/v1/stores/${other.storeId}/products`, {
      cookie: other.cookie,
      body: { title: 'One too many' },
    });
    expect(refused.body.code).toBe('plan_limit_exceeded');
    expect(await storeOf(other.storeId)).toMatchObject({
      overrides: [{ key: 'products.max', value: 0, reason }],
    });
    expect((await as('finance')('PUT', path, { value: 'many', reason })).status).toBe(422);
    const past = { value: 1, reason, expiresAt: '2020-01-01T00:00:00.000Z' };
    expect((await as('finance')('PUT', path, past)).status).toBe(422);
    expect((await as('finance')('POST', `${path}/remove`, { reason })).status).toBe(204);
    expect((await as('finance')('POST', `${path}/remove`, { reason })).status).toBe(404);
  });

  it('grants credit once, however often the request is repeated', async () => {
    const path = `/organizations/${other.organizationId}`;
    const grant = { requestId: randomUUID(), amount: 1_200, currency: 'IRR', reason };
    expect((await as('finance')('POST', `${path}/credits`, grant)).status).toBe(204);
    expect((await as('finance')('POST', `${path}/credits`, grant)).status).toBe(204);
    const { body } = await admin('GET', path);
    expect(body.credits).toEqual([{ currency: 'IRR', balance: 1_200 }]);
    const reused = await as('finance')('POST', `${path}/credits`, { ...grant, amount: 9 });
    expect(reused.status).toBe(409);
    const foreign = { ...grant, requestId: randomUUID(), currency: 'KWD' };
    expect((await as('finance')('POST', `${path}/credits`, foreign)).status).toBe(422);
  });

  it('leaves the second factor of staff alone', async () => {
    const reply = await admin('POST', `/users/${staff.support.userId}/actions/reset-mfa`, {
      reason,
    });
    expect(reply.status).toBe(409);
  });
});

describe('reports of abuse (P7.4.5)', () => {
  it('finds the store, and suspends it with the decision', async () => {
    const store = await freshStore();
    const url = `https://${store.handle}.${harness.env.STORES_DOMAIN}/`;
    const report = await as('support')('POST', '/abuse-reports', {
      category: 'counterfeit',
      url,
      details: 'Copies of our lamps.',
      reporterEmail: 'brand@example.com',
    });
    expect(report.body).toMatchObject({ store: { id: store.storeId }, status: 'open' });
    const path = `/abuse-reports/${String(report.body.id)}`;
    const taken = await as('trust_safety')('POST', `${path}/actions/take`);
    expect(taken.body).toMatchObject({
      status: 'reviewing',
      assignedTo: staff.trust_safety.email,
    });
    const closing = { outcome: 'closed', reason };
    expect((await as('trust_safety')('POST', `${path}/actions/resolve`, closing)).status).toBe(403);
    const decision = { outcome: 'suspended', reason: 'The brand confirmed it' };
    const decided = await as('trust_safety')('POST', `${path}/actions/resolve`, decision);
    expect(decided.body).toMatchObject({
      status: 'resolved',
      outcome: 'suspended',
      store: { status: 'suspended' },
    });
    const actions = (await entriesOf(decided.requestId)).map(({ action }) => action).sort();
    expect(actions).toEqual(['abuse_report.resolved', 'store.suspended']);
    expect((await as('trust_safety')('POST', `${path}/actions/resolve`, decision)).status).toBe(
      409,
    );
    const list = await as('trust_safety')('GET', '/abuse-reports?status=resolved&limit=1');
    expect((list.body.data as { id: string }[])[0]?.id).toBe(report.body.id);
  });
});

describe('the platform itself (P7.4.6, P7.4.7)', () => {
  const catalog = async () => {
    const reply = await harness.call('GET', `/admin/v1/stores/${other.storeId}/themes/catalog`, {
      cookie: other.cookie,
    });
    return (reply.body.data as { slug: string }[]).map(({ slug }) => slug);
  };

  it('retires a theme for those who would add it, but never the default one', async () => {
    const theme = await aTheme();
    expect(await catalog()).toContain('bazaar');
    await admin('PATCH', `/themes/${theme.id}`, { status: 'retired', reason });
    expect(await catalog()).not.toContain('bazaar');
    const refused = await harness.call('POST', `/admin/v1/stores/${other.storeId}/themes`, {
      cookie: other.cookie,
      body: { themeId: theme.id },
    });
    expect(refused.status).toBe(404);
    await admin('PATCH', `/themes/${theme.id}`, { status: 'available', reason });
    expect(await catalog()).toContain('bazaar');

    const { body } = await admin('GET', '/themes');
    const base = (body.data as { id: string; slug: string }[]).find(({ slug }) => slug === 'base');
    const retiring = await admin('PATCH', `/themes/${base?.id ?? ''}`, {
      status: 'retired',
      reason,
    });
    expect(retiring.status).toBe(409);
  });

  it('turns a flag on for a store at once', async () => {
    const flag = { description: 'Follows at once', enabled: true, rules: null };
    await admin('PUT', '/flags/console.at_once', flag);
    const me = await harness.call('GET', '/admin/v1/me', { cookie: other.cookie });
    expect(me.body.flags).toMatchObject({ 'console.at_once': true });
  });

  it('counts the day’s figures, and counts them again without doubling them', async () => {
    const job = harness.worker.get(PlatformMetricsProcessor, { strict: false });
    await job.process();
    await job.process();
    const { body } = await as('finance')('GET', '/metrics?days=7');
    const today = systemClock.now().toISOString().slice(0, 10);
    const series = body.series as {
      metric: string;
      currency: string | null;
      points: { day: string; value: number }[];
    }[];
    const value = (metric: string) =>
      series.find((one) => one.metric === metric)?.points.find(({ day }) => day === today)?.value;
    const { rows } = await system.query<{ count: number }>(
      `select count(*)::int as count from platform.stores
        where provisioned_at is not null and status in ('trial', 'active', 'past_due')`,
    );
    expect(value('stores.active')).toBe(rows[0]?.count);
    expect(value('accounts.created')).toBeGreaterThan(0);
    expect(body.updatedAt).not.toBeNull();
  });
});

describe('announcements (P7.9.5)', () => {
  const shown = async (locale: string): Promise<readonly Record<string, unknown>[]> => {
    const reply = await harness.call('GET', `/admin/v1/announcements?locale=${locale}`, {
      cookie: merchant.cookie,
    });
    expect(reply.status, reply.text).toBe(200);
    return reply.body.data as Record<string, unknown>[];
  };

  it('are read in one’s own language from their beginning until they end', async () => {
    await system.query('delete from platform.announcements');
    const tomorrow = new Date(systemClock.now().getTime() + 86_400_000).toISOString();
    await announced({ startsAt: tomorrow });
    const id = await announced();
    await announced({ tone: 'warning', texts: { en: { title: 'Outage', body: 'Now.' } } });

    expect((await shown('fa-IR')).map(({ title, locale }) => [title, locale])).toEqual([
      ['Outage', 'en'],
      ['نگهداری', 'fa'],
    ]);
    expect((await admin('POST', `/announcements/${id}/end`)).status).toBe(200);
    expect((await admin('POST', `/announcements/${id}/end`)).status).toBe(409);
    expect((await shown('en')).map(({ title }) => title)).toEqual(['Outage']);
  });

  it('end after they begin', async () => {
    const reply = await admin('POST', '/announcements', {
      tone: 'info',
      texts: { en: { title: 'Late', body: 'Too late.' } },
      endsAt: '2020-01-01T00:00:00.000Z',
    });
    expect(reply.status).toBe(422);
  });
});
