// The console's controllers without a database (P7-WP4): every reply is what its contract says, and
// every change goes through `ConsoleChanges` with the action of its route and the reason. What the
// database makes of them is in console.int.test.ts.
import {
  extendTrial,
  getConsoleOrganization,
  getConsoleStore,
  getConsoleUser,
  getPlatformMetrics,
  listConsoleFlags,
  listConsoleOrganizations,
  listConsolePlans,
  listConsoleStores,
  listConsoleThemes,
  listConsoleUsers,
  listPlatformAuditLog,
  listPlatformStaff,
} from '@sb/contracts';
import { appError, encodeTypeId, err, ID_PREFIXES, manualClock, ok, type Uuid } from '@sb/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  EntitlementsService,
  PlanCatalog,
  StaffBilling,
  UsageMeters,
} from '../../modules/billing/index.ts';
import type { StaffStoreActions } from '../../modules/tenancy/index.ts';
import type { FlagAdmin } from '../../modules/platform/application/flag-admin.ts';
import type { ControlTransaction } from '../../runtime/database/control-transaction.ts';
import type { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { orProblem } from '../../runtime/http/problem-filter.ts';
import type { StaffContext } from '../../runtime/tenant/staff-context.ts';
import { TEST_ENTITLEMENTS } from '../../modules/tenancy/test-support/testbed.ts';
import type { SecondFactorReset } from '../second-factor-reset.ts';
import type { ConsoleChanges, ConsoleEntry } from './console-changes.ts';
import type { ConsoleDirectory, StoreDetails, UserDetails } from './console-directory.ts';
import { ConsoleCustomersController } from './customers.controller.ts';
import type { Oversight } from './oversight.ts';
import { ConsolePlatformController } from './platform.controller.ts';
import type { ThemeShelf } from './theme-shelf.ts';

const AT = new Date('2026-12-26T10:00:00.000Z');
const NOW = AT.toISOString();
const ID = '01938c1a-7b00-7000-8000-000000000001' as Uuid;
const STAFF: StaffContext = { userId: ID, email: 'ada@example.com', role: 'admin' };
const reason = 'Asked for by the merchant';

/** Only what a test calls; anything else would fail as not a function. */
const standIn = <T>(members: Partial<Record<keyof T, unknown>>): T => members as T;
/** The part of a route's input that a handler reads, as the interceptor has checked it. */
const asked = <T>(input: Partial<NoInfer<T>>): T => input as T;
const id = (entity: keyof typeof ID_PREFIXES): string => encodeTypeId(ID_PREFIXES[entity], ID);
const answers = (value: unknown) => vi.fn(() => Promise.resolve(value));

const entries: ConsoleEntry[] = [];
const transaction = standIn<ControlTransaction>({});
const changes = standIn<ConsoleChanges>({
  onPlatform: async (_staff: unknown, work: Parameters<ConsoleChanges['onPlatform']>[1]) => {
    const { entry, value } = orProblem(await work(transaction));
    if (entry !== null) entries.push(entry);
    return value;
  },
  inStore: async (
    _staff: unknown,
    _storeId: unknown,
    entry: ConsoleEntry,
    work: Parameters<ConsoleChanges['inStore']>[3],
  ) => {
    const value = orProblem(await work(transaction));
    entries.push(entry);
    return value;
  },
});

const person = { userId: ID, email: 'grace@example.com', name: 'Grace', role: 'owner' };
const storeRecord: StoreDetails = {
  id: ID,
  handle: 'lamps',
  name: 'Lamps',
  status: 'trial',
  organizationName: 'Grace',
  planCode: 'growth',
  createdAt: AT,
  organizationId: ID,
  organizationStatus: 'active',
  ownerEmail: person.email,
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
    planVersion: 1,
    interval: null,
    trialEndsAt: AT,
    currentPeriodEnd: null,
  },
  invoices: [{ number: 1, status: 'paid', total: 100, currency: 'IRR', issuedAt: AT, paidAt: AT }],
  domains: [],
  overrides: [{ key: 'staff.max', value: 9, reason, expiresAt: null }],
  staff: [person],
};
const organizationRecord = {
  id: ID,
  name: 'Grace',
  status: 'active',
  ownerEmail: person.email,
  storeCount: 1,
  createdAt: AT,
  billingEmail: person.email,
  countryCode: 'IR',
  mfaRequired: false,
  members: [person],
  stores: [storeRecord],
  credits: [{ currency: 'IRR', balance: 5 }],
};
const userRecord: UserDetails = {
  id: ID,
  email: person.email,
  name: 'Grace',
  status: 'active',
  createdAt: AT,
  lastSignInAt: null,
  emailVerified: true,
  hasMfa: true,
  platformRole: null,
  sessions: 1,
  organizations: [{ id: ID, name: 'Grace', role: 'owner' }],
  stores: [{ id: ID, name: 'Lamps', role: 'admin' }],
};

beforeEach(() => {
  entries.length = 0;
});

describe('organizations, stores and users in the console (PLT-001, PLT-003, PLT-004)', () => {
  const directory = {
    organizations: answers([organizationRecord]),
    organization: answers(organizationRecord),
    stores: answers([storeRecord]),
    store: answers(storeRecord),
    users: answers([userRecord]),
    user: answers(userRecord),
  };
  const actions = {
    suspend: answers(ok(null)),
    reinstate: answers(ok(null)),
    close: answers(err(appError('conflict', 'The store is closed already.'))),
  };
  const billing = {
    grantCredit: answers(ok(true)),
    extendTrial: answers(ok({ trialEndsAt: AT })),
    setOverride: answers(ok(null)),
    removeOverride: answers(ok(null)),
  };
  const invalidate = answers(undefined);
  const reset = answers(ok(null));
  const controller = new ConsoleCustomersController(
    standIn<ConsoleDirectory>(directory),
    changes,
    standIn<StaffStoreActions>(actions),
    standIn<StaffBilling>(billing),
    standIn<EntitlementsService>({ forStore: answers({ values: TEST_ENTITLEMENTS }), invalidate }),
    standIn<UsageMeters>({
      read: answers([{ entitlement: 'staff.max', used: 1, limit: 5, level: 'fine' }]),
    }),
    standIn<UnitOfWork>({ run: (_store: unknown, work: () => unknown) => work() }),
    standIn<SecondFactorReset>({ reset }),
  );
  const ofStore = { params: { storeId: id('store') } } as const;

  it('shows them as the contracts say', async () => {
    const query = { q: 'lamps' };
    const lists = [
      [listConsoleOrganizations, await controller.organizations(asked({ query }))],
      [listConsoleStores, await controller.stores(asked({ query }))],
      [listConsoleUsers, await controller.users(asked({ query }))],
    ] as const;
    for (const [route, reply] of lists) {
      expect(route.responses[200].parse(reply).data, route.operationId).toHaveLength(1);
    }
    const organization = await controller.organization(
      asked({ params: { orgId: id('organization') } }),
    );
    expect(getConsoleOrganization.responses[200].parse(organization)).toMatchObject({
      credits: [{ currency: 'IRR', balance: 5 }],
    });
    expect(
      getConsoleStore.responses[200].parse(await controller.store(asked(ofStore))),
    ).toMatchObject({
      launchedAt: NOW,
      closedAt: null,
      meters: [{ entitlement: 'staff.max', used: 1, limit: 5 }],
    });
    const user = await controller.user(asked({ params: { userId: id('user') } }));
    expect(getConsoleUser.responses[200].parse(user)).toMatchObject({ lastSignInAt: null });

    directory.store.mockResolvedValueOnce(null);
    await expect(controller.store(asked(ofStore))).rejects.toThrow('Store');
  });

  it('records what is done to a store with the reason, and nothing that was refused', async () => {
    const body = { reason };
    await controller.suspend(asked({ ...ofStore, body }), STAFF);
    await controller.reinstate(asked({ ...ofStore, body }), STAFF);
    await expect(controller.close(asked({ ...ofStore, body }), STAFF)).rejects.toThrow(
      'closed already',
    );
    const trial = await controller.extendTrial(
      asked({ ...ofStore, body: { reason, days: 7 } }),
      STAFF,
    );
    expect(extendTrial.responses[200].parse(trial)).toEqual({ trialEndsAt: NOW });
    const params = { storeId: id('store'), key: 'staff.max' } as const;
    await controller.setOverride(
      asked({ params, body: { value: 9, reason, expiresAt: NOW } }),
      STAFF,
    );
    await controller.removeOverride(asked({ params, body }), STAFF);

    expect(entries.map(({ action }) => action)).toEqual([
      'store.suspended',
      'store.reinstated',
      extendTrial.audit,
      'entitlement_override.set',
      'entitlement_override.removed',
    ]);
    expect(entries.every(({ summary }) => summary?.reason === reason)).toBe(true);
    // The plan’s limits are asked for at every request, from a cache.
    expect(invalidate).toHaveBeenCalledTimes(2);
  });

  it('records a credit once, however often it is asked for', async () => {
    const input = {
      params: { orgId: id('organization') },
      body: { amount: 500, currency: 'IRR', reason, requestId: ID },
    } as const;
    await controller.grantCredit(asked(input), STAFF);
    billing.grantCredit.mockResolvedValueOnce(ok(false));
    await controller.grantCredit(asked(input), STAFF);
    expect(entries).toHaveLength(1);
  });

  it('takes no second factor off an account of the staff', async () => {
    const input = { params: { userId: id('user') }, body: { reason } };
    await controller.resetMfa(asked(input), STAFF);
    expect(reset).toHaveBeenCalledWith({
      account: { userId: ID },
      reason,
      operator: { staffId: ID },
    });
    directory.user.mockResolvedValueOnce({ ...userRecord, platformRole: 'support' });
    await expect(controller.resetMfa(asked(input), STAFF)).rejects.toThrow();
    expect(reset).toHaveBeenCalledTimes(1);
  });
});

describe('the platform itself in the console (PLT-006, PLT-007)', () => {
  const plan = {
    id: ID,
    code: 'growth',
    name: 'Growth',
    version: 1,
    priceMonthlyAmount: 100,
    priceAnnualAmount: 1_000,
    currencyCode: 'IRR',
    entitlements: TEST_ENTITLEMENTS,
    visibility: 'public',
    createdAt: AT,
  } as const;
  const flag = { key: 'new-editor', description: 'The new editor', enabled: true, updatedAt: AT };
  const flags = {
    list: answers([
      { ...flag, rules: null },
      { ...flag, key: 'broken', rules: 'invalid' },
    ]),
    set: vi.fn((change: { readonly rules: unknown }) =>
      Promise.resolve(ok({ ...flag, rules: change.rules })),
    ),
    remove: answers(true),
  };
  const shelf = {
    list: answers([
      {
        id: ID,
        slug: 'base',
        name: 'Base',
        author: 'StoreBuilder',
        status: 'available',
        versions: [{ version: '1.0.0', status: 'released', releasedAt: AT }],
      },
    ]),
    setStatus: answers(ok('base')),
    setVersionStatus: answers(err(appError('conflict', 'New stores start with this theme.'))),
  };
  const plans = {
    list: answers([plan]),
    publish: answers(ok(plan)),
    setVisibility: answers(ok({ ...plan, visibility: 'hidden' })),
  };
  const auditEntry = {
    id: ID,
    occurredAt: AT,
    actorType: 'staff',
    actorEmail: 'ada@example.com',
    action: 'store.viewed',
    resourceId: ID,
    storeId: ID,
    summary: {},
    ip: null,
  };
  const oversight = {
    staff: answers([{ ...person, role: 'admin', isActive: true, hasMfa: true, updatedAt: AT }]),
    auditLog: answers([auditEntry, { ...auditEntry, storeId: null }]),
    metrics: answers({
      updatedAt: AT,
      series: [
        { metric: 'stores.active', currency: null, points: [{ day: '2026-12-26', value: 3 }] },
      ],
    }),
  };
  const controller = new ConsolePlatformController(
    standIn<ThemeShelf>(shelf),
    standIn<FlagAdmin>(flags),
    standIn<PlanCatalog>(plans),
    standIn<Oversight>(oversight),
    changes,
    manualClock(NOW),
  );

  it('shows them as the contracts say', async () => {
    const [theme] = listConsoleThemes.responses[200].parse(await controller.themes()).data;
    expect(theme?.versions).toEqual([{ version: '1.0.0', status: 'released', releasedAt: NOW }]);
    expect(listConsolePlans.responses[200].parse(await controller.plans()).data).toMatchObject([
      { code: 'growth', priceMonthly: 100 },
    ]);
    expect(listPlatformStaff.responses[200].parse(await controller.staff()).data).toHaveLength(1);
    // Rules nobody can read turn a flag off, and are shown as broken.
    expect(listConsoleFlags.responses[200].parse(await controller.flags()).data).toMatchObject([
      { key: 'new-editor', isBroken: false, rules: null },
      { key: 'broken', isBroken: true, rules: null },
    ]);
  });

  it('counts the days of the figures from today', async () => {
    const reply = await controller.metrics(asked({ query: { days: 30 } }));
    expect(getPlatformMetrics.responses[200].parse(reply).updatedAt).toBe(NOW);
    expect(oversight.metrics).toHaveBeenCalledWith('2026-11-27');
  });

  it('reads the audit log a page at a time', async () => {
    const query = { limit: 1, staffOnly: true, storeId: id('store') };
    const reply = await controller.auditLog(asked({ query }));
    const { data, page } = listPlatformAuditLog.responses[200].parse(reply);
    expect(data).toMatchObject([{ action: 'store.viewed', storeId: id('store') }]);
    expect(page.nextCursor).not.toBeNull();
    await controller.auditLog(asked({ query: { ...query, cursor: page.nextCursor ?? '' } }));
    expect(oversight.auditLog).toHaveBeenLastCalledWith(
      { storeId: ID, actorId: null, staffOnly: true },
      { at: AT, id: ID },
      2,
    );
  });

  it('changes a theme with a record, and refuses without one', async () => {
    const params = { themeId: id('theme') };
    await controller.themeStatus(asked({ params, body: { status: 'retired', reason } }), STAFF);
    await expect(
      controller.themeVersionStatus(
        asked({ params: { ...params, version: '1.0.0' }, body: { status: 'withdrawn', reason } }),
        STAFF,
      ),
    ).rejects.toThrow('New stores start');
    expect(entries).toEqual([
      {
        action: 'theme.status_changed',
        resourceId: ID,
        summary: { theme: 'base', status: 'retired', reason },
      },
    ]);
  });

  it('sets, targets and removes flags in the name of the member of staff', async () => {
    const params = { key: 'new-editor' };
    const targeted = await controller.setFlag(
      asked({
        params,
        body: {
          description: '',
          enabled: true,
          rules: { percentage: 10, staff: true, stores: [id('store')] },
        },
      }),
      STAFF,
    );
    expect(targeted.rules).toEqual({ percentage: 10, staff: true, stores: [id('store')] });
    expect(flags.set.mock.lastCall?.[0]).toMatchObject({
      rules: { stores: [ID] },
      operator: { staffId: ID },
    });
    const everybody = await controller.setFlag(
      asked({ params, body: { description: '', enabled: true, rules: null } }),
      STAFF,
    );
    expect(everybody.rules).toBeNull();
    await controller.removeFlag(asked({ params }), STAFF);
    flags.remove.mockResolvedValueOnce(false);
    await expect(controller.removeFlag(asked({ params }), STAFF)).rejects.toThrow('Flag');
  });

  it('publishes a plan and says who sees it', async () => {
    const body = {
      code: 'growth',
      name: 'Growth',
      currency: 'IRR',
      priceMonthly: 100,
      priceAnnual: 1_000,
      entitlements: TEST_ENTITLEMENTS,
      visibility: 'public',
    } as const;
    await controller.publishPlan(asked({ body }), STAFF);
    expect(plans.publish).toHaveBeenCalledWith(
      expect.objectContaining({ priceMonthlyAmount: 100, currencyCode: 'IRR' }),
      { staffId: ID, operator: null },
    );
    const hidden = await controller.planVisibility(
      asked({ params: { planId: id('plan') }, body: { visibility: 'hidden' } }),
      STAFF,
    );
    expect(hidden.visibility).toBe('hidden');
  });
});
