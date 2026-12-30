import {
  appError,
  encodeTypeId,
  ID_PREFIXES,
  notFoundError,
  ok,
  type Uuid,
  validationError,
} from '@sb/core';
import { describe, expect, it, vi } from 'vitest';

import {
  PLATFORM_USAGE,
  type PlatformCommandDependencies,
  runPlatformCommand,
} from './platform-command.ts';
import { SEARCH_LIMIT, type StoreDetails } from './platform-directory.ts';
import type { StatusChange } from './store-status.ts';
import type { SecondFactorResetRequest } from './second-factor-reset.ts';

const orgId = '0193c0a0-0000-7000-8000-0000000000b1' as Uuid;
const storeId = '0193c0a0-0000-7000-8000-0000000000c1' as Uuid;
const ada = '0193c0a0-0000-7000-8000-0000000000a1' as Uuid;
const AT = new Date('2026-12-08T10:00:00.000Z');
const ORG = encodeTypeId('org', orgId);
const STORE = encodeTypeId('store', storeId);
const PAYMENT = encodeTypeId(ID_PREFIXES.paymentSession, ada);

const DETAILS: StoreDetails = {
  id: storeId,
  handle: 'northwind',
  name: 'Northwind Lamps',
  status: 'trial',
  statusChangedAt: AT,
  countryCode: 'DE',
  currencyCode: 'EUR',
  timezone: 'Europe/Berlin',
  defaultLocale: 'de',
  createdAt: AT,
  provisionedAt: AT,
  closedAt: null,
  organization: { id: orgId, name: 'Northwind', status: 'active', ownerEmail: 'ada@example.com' },
  subscription: {
    status: 'trialing',
    planCode: 'growth',
    planVersion: 1,
    trialEndsAt: new Date('2026-12-22T10:00:00.000Z'),
  },
  domains: [
    {
      hostname: 'northwind.stores.localhost',
      kind: 'platform',
      isPrimary: true,
      verificationStatus: 'verified',
      tlsStatus: 'active',
    },
  ],
  storeMemberCount: 2,
  organizationMemberCount: 1,
};

function setup(overrides: Partial<PlatformCommandDependencies> = {}) {
  const lines: string[] = [];
  const deps: PlatformCommandDependencies = {
    directory: {
      findOrganizations: vi.fn(() =>
        Promise.resolve([
          {
            id: orgId,
            name: 'Northwind',
            status: 'active',
            ownerEmail: 'ada@example.com',
            storeCount: 2,
          },
        ]),
      ),
      findStores: vi.fn(() =>
        Promise.resolve([
          {
            id: storeId,
            handle: 'northwind',
            name: 'Northwind Lamps',
            status: 'trial',
            organizationName: 'Northwind',
          },
        ]),
      ),
      resolveStore: vi.fn((reference: string) =>
        Promise.resolve(reference === 'northwind' ? storeId : null),
      ),
      showStore: vi.fn(() => Promise.resolve(DETAILS)),
    },
    statuses: {
      change: vi.fn((change: StatusChange) =>
        Promise.resolve(
          ok({
            id: storeId,
            organizationId: orgId,
            handle: 'northwind',
            name: 'Northwind Lamps',
            status: change.to,
            from: 'trial' as const,
            isDevelopment: false,
            countryCode: 'DE',
            currencyCode: 'EUR',
            timezone: 'Europe/Berlin',
            defaultLocale: 'de',
            provisionedAt: AT,
            launchedAt: null,
            closedAt: null,
            suspendedBy: null,
            statusChangedAt: AT,
            createdAt: AT,
          }),
        ),
      ),
    },
    collections: {
      rebuild: vi.fn(() => Promise.resolve(2)),
    },
    search: {
      reindex: vi.fn(() => Promise.resolve('mj3k2a')),
    },
    themes: {
      installDefault: vi.fn(() => Promise.resolve({ stores: 1, installed: 1 })),
    },
    stuck: {
      payments: vi.fn(() =>
        Promise.resolve([
          {
            storeId,
            sessionId: ada,
            provider: 'zarinpal',
            mode: 'live' as const,
            status: 'captured' as const,
            amount: 2_500_000,
            currencyCode: 'IRR',
            since: AT,
          },
        ]),
      ),
      refunds: vi.fn(() =>
        Promise.resolve([{ storeId, orderId: orgId, refundId: ada, since: AT }]),
      ),
    },
    plans: {
      list: vi.fn(() => Promise.resolve([])),
      publish: vi.fn(() => Promise.reject(new Error('not used'))),
      setVisibility: vi.fn(() => Promise.reject(new Error('not used'))),
    },
    readFile: () => Promise.reject(new Error('not used')),
    keys: {
      rotate: vi.fn(() =>
        Promise.resolve({ keyId: 'k2', sealed: { 'tenant.sender_domains': 3 }, unopened: 0 }),
      ),
      inUse: vi.fn(() => Promise.resolve(new Map([['k2', 3]]))),
    },
    accounts: {
      reset: vi.fn(({ account }: SecondFactorResetRequest) =>
        Promise.resolve(
          'email' in account && account.email === 'ada@example.com'
            ? ok(null)
            : { ok: false as const, error: notFoundError('Account') },
        ),
      ),
    },
    returned: { markReturned: vi.fn(() => Promise.resolve(ok(null))) },
    staff: {
      list: vi.fn(() =>
        Promise.resolve([
          {
            userId: ada,
            email: 'ada@example.com',
            name: 'Ada Lovelace',
            role: 'admin' as const,
            isActive: true,
            updatedAt: AT,
          },
        ]),
      ),
      // Every grant in these tests is of `admin`; StaffAdmin's own tests cover the rest.
      grant: vi.fn(({ email }: { email: string }) =>
        Promise.resolve(
          ok({
            userId: ada,
            email,
            name: 'Ada',
            role: 'admin' as const,
            isActive: true,
            updatedAt: AT,
          }),
        ),
      ),
      revoke: vi.fn(({ email }: { email: string }) =>
        Promise.resolve(
          ok({
            userId: ada,
            email,
            name: 'Ada',
            role: 'admin' as const,
            isActive: false,
            updatedAt: AT,
          }),
        ),
      ),
    },
    operator: 'ops',
    print: (line) => {
      lines.push(line);
    },
    ...overrides,
  };
  return { deps, lines };
}

describe('secrets rotate (P7.8.5)', () => {
  it('says what was sealed again and whether an old key is still needed', async () => {
    const { deps, lines } = setup();
    expect(await runPlatformCommand(['secrets', 'rotate'], deps)).toBe(0);
    expect(deps.keys?.rotate).toHaveBeenCalledWith('ops');
    expect(lines).toEqual([
      'tenant.sender_domains: 3 sealed again with k2.',
      'Key k2 seals 3 secret(s).',
      'No other key is needed by this database. A backup from before still needs the old one.',
    ]);
  });

  it('fails while a secret does not open, and without the system role', async () => {
    const left = setup();
    if (left.deps.keys === undefined) throw new Error('No keys');
    vi.mocked(left.deps.keys.rotate).mockResolvedValue({ keyId: 'k2', sealed: {}, unopened: 1 });
    vi.mocked(left.deps.keys.inUse).mockResolvedValue(new Map([['k1', 1]]));
    expect(await runPlatformCommand(['secrets', 'rotate'], left.deps)).toBe(1);
    expect(left.lines).toContain('1 secret(s) do not open with any configured key and were left.');
    const without = setup({ keys: undefined });
    expect(await runPlatformCommand(['secrets', 'rotate'], without.deps)).toBe(1);
    expect(await runPlatformCommand(['secrets', 'burn'], without.deps)).toBe(2);
  });
});

describe('runPlatformCommand', () => {
  it('finds organizations, naming the operator for the audit log', async () => {
    const { deps, lines } = setup();

    expect(await runPlatformCommand(['organizations', 'find', 'north'], deps)).toBe(0);
    expect(deps.directory.findOrganizations).toHaveBeenCalledWith('north', 'ops');
    expect(lines).toEqual([`${ORG}  Northwind  active  owner ada@example.com  2 store(s)`]);
  });

  it('finds stores, and says when nothing matches', async () => {
    const { deps, lines } = setup();

    expect(await runPlatformCommand(['stores', 'find', 'north'], deps)).toBe(0);
    vi.mocked(deps.directory.findStores).mockResolvedValueOnce([]);
    expect(await runPlatformCommand(['stores', 'find', 'nothing'], deps)).toBe(0);

    expect(lines).toEqual([
      `${STORE}  northwind  trial  Northwind Lamps  (Northwind)`,
      'No store matches "nothing".',
    ]);
  });

  it('says when a search reaches its limit', async () => {
    const { deps, lines } = setup();
    const many = Array.from({ length: SEARCH_LIMIT }, (_, index) => ({
      id: storeId,
      handle: `store-${String(index)}`,
      name: 'Store',
      status: 'trial',
      organizationName: 'Northwind',
    }));
    vi.mocked(deps.directory.findStores).mockResolvedValueOnce(many);

    expect(await runPlatformCommand(['stores', 'find', 'store'], deps)).toBe(0);
    expect(lines).toHaveLength(SEARCH_LIMIT + 1);
    expect(lines.at(-1)).toBe('Only the first 20 matches are listed: narrow the search.');
  });

  it('shows a store by handle, TypeID or hostname', async () => {
    const { deps, lines } = setup();

    expect(await runPlatformCommand(['stores', 'show', 'northwind'], deps)).toBe(0);
    expect(deps.directory.showStore).toHaveBeenCalledWith(storeId, 'ops');
    expect(lines).toEqual([
      `Northwind Lamps  ${STORE}`,
      '  handle         northwind',
      '  status         trial since 2026-12-08T10:00:00.000Z',
      `  organization   Northwind  ${ORG}  active, owner ada@example.com`,
      '  plan           growth v1, trialing until 2026-12-22T10:00:00.000Z',
      '  locale         DE  EUR  Europe/Berlin  de',
      '  created        2026-12-08T10:00:00.000Z, provisioned 2026-12-08T10:00:00.000Z',
      '  domain         northwind.stores.localhost  platform, primary, verified, TLS active',
      '  members        2 store member(s), 1 organization member(s)',
    ]);
  });

  it('reports a store it cannot find, with exit code 1', async () => {
    const { deps, lines } = setup();

    expect(await runPlatformCommand(['stores', 'show', 'elsewhere'], deps)).toBe(1);
    expect(lines).toEqual(['No store is named "elsewhere" (TypeID, handle or hostname).']);
    expect(deps.directory.showStore).not.toHaveBeenCalled();
  });

  it('changes a store’s status with a reason', async () => {
    const { deps, lines } = setup();

    const code = await runPlatformCommand(
      ['stores', 'set-status', 'northwind', 'suspended', '--reason', 'Abuse report 42'],
      deps,
    );

    expect(code).toBe(0);
    expect(deps.statuses.change).toHaveBeenCalledWith({
      storeId,
      to: 'suspended',
      reason: 'Abuse report 42',
      operator: 'ops',
    });
    expect(lines).toEqual([`Northwind Lamps  ${STORE}: trial → suspended.`]);
  });

  it('requires a reason and a known status before changing anything', async () => {
    const { deps, lines } = setup();

    expect(await runPlatformCommand(['stores', 'set-status', 'northwind', 'suspended'], deps)).toBe(
      2,
    );
    expect(
      await runPlatformCommand(
        ['stores', 'set-status', 'northwind', 'paused', '--reason', 'x'],
        deps,
      ),
    ).toBe(2);
    expect(
      await runPlatformCommand(
        ['stores', 'set-status', 'northwind', 'suspended', '--reason', ' '],
        deps,
      ),
    ).toBe(2);

    expect(lines).toEqual([
      'set-status needs --reason <text>: it is kept in the audit log.',
      'Unknown status paused: one of trial, active, past_due, suspended, closed.',
      'set-status needs --reason <text>: it is kept in the audit log.',
    ]);
    expect(deps.statuses.change).not.toHaveBeenCalled();
  });

  it('reports a transition the lifecycle refuses, with exit code 1', async () => {
    const { deps, lines } = setup();
    vi.mocked(deps.statuses.change).mockResolvedValueOnce({
      ok: false,
      error: appError('conflict', 'A closed store cannot become suspended.'),
    });

    const code = await runPlatformCommand(
      ['stores', 'set-status', 'northwind', 'suspended', '--reason', 'x'],
      deps,
    );

    expect(code).toBe(1);
    expect(lines).toEqual(['A closed store cannot become suspended.']);
  });

  it('installs the default theme in a store or in every store, naming the operator', async () => {
    const { deps, lines } = setup();

    expect(await runPlatformCommand(['themes', 'install-default', 'northwind'], deps)).toBe(0);
    vi.mocked(deps.themes.installDefault).mockResolvedValueOnce({ stores: 1, installed: 0 });
    expect(await runPlatformCommand(['themes', 'install-default', 'northwind'], deps)).toBe(0);
    vi.mocked(deps.themes.installDefault).mockResolvedValueOnce({ stores: 40, installed: 3 });
    expect(await runPlatformCommand(['themes', 'install-default', '--all'], deps)).toBe(0);
    expect(await runPlatformCommand(['themes', 'install-default', 'nowhere'], deps)).toBe(1);
    expect(await runPlatformCommand(['themes', 'install-default'], deps)).toBe(2);
    expect(await runPlatformCommand(['themes', 'install', 'northwind'], deps)).toBe(2);

    const store = encodeTypeId('store', storeId);
    expect(lines.slice(0, 4)).toEqual([
      `${store}: the default theme is installed and published.`,
      `${store} has a published theme already.`,
      'Default theme installed in 3 of 40 store(s).',
      'No store is named "nowhere" (TypeID, handle or hostname).',
    ]);
    expect(deps.themes.installDefault).toHaveBeenCalledWith({ storeId, operator: deps.operator });
    expect(deps.themes.installDefault).toHaveBeenCalledWith({
      storeId: null,
      operator: deps.operator,
    });
  });

  it('queues a rebuild of a store’s automated collections, naming the operator', async () => {
    const { deps, lines } = setup();

    expect(await runPlatformCommand(['collections', 'rebuild', 'northwind'], deps)).toBe(0);
    vi.mocked(deps.collections.rebuild).mockResolvedValueOnce(0);
    expect(await runPlatformCommand(['collections', 'rebuild', 'northwind'], deps)).toBe(0);
    expect(await runPlatformCommand(['collections', 'rebuild', 'nowhere'], deps)).toBe(1);
    expect(await runPlatformCommand(['collections', 'rebuild'], deps)).toBe(2);

    const store = encodeTypeId('store', storeId);
    expect(lines.slice(0, 3)).toEqual([
      `${store}: 2 automated collection(s) queued for a rebuild.`,
      `${store} has no automated collections.`,
      'No store is named "nowhere" (TypeID, handle or hostname).',
    ]);
    expect(deps.collections.rebuild).toHaveBeenCalledWith({ storeId, operator: deps.operator });
  });

  it('queues a reindex of a store’s products, or of every store, naming the operator', async () => {
    const { deps, lines } = setup();

    expect(await runPlatformCommand(['search', 'reindex', 'northwind'], deps)).toBe(0);
    expect(await runPlatformCommand(['search', 'reindex', '--all'], deps)).toBe(0);
    expect(await runPlatformCommand(['search', 'reindex', 'nowhere'], deps)).toBe(1);
    expect(await runPlatformCommand(['search', 'reindex'], deps)).toBe(2);
    expect(await runPlatformCommand(['search', 'rebuild', 'northwind'], deps)).toBe(2);

    expect(lines.slice(0, 3)).toEqual([
      `${encodeTypeId('store', storeId)}: reindex mj3k2a queued.`,
      'Reindex mj3k2a of every store queued; the worker swaps the new index in at the end.',
      'No store is named "nowhere" (TypeID, handle or hostname).',
    ]);
    expect(vi.mocked(deps.search.reindex).mock.calls).toEqual([
      [{ storeId, operator: deps.operator }],
      [{ storeId: null, operator: deps.operator }],
    ]);
  });

  it('lists, grants and revokes platform staff', async () => {
    const { deps, lines } = setup();

    expect(await runPlatformCommand(['staff', 'list'], deps)).toBe(0);
    expect(await runPlatformCommand(['staff', 'grant', 'ada@example.com', 'admin'], deps)).toBe(0);
    expect(await runPlatformCommand(['staff', 'revoke', 'ada@example.com'], deps)).toBe(0);

    expect(deps.staff?.grant).toHaveBeenCalledWith({
      email: 'ada@example.com',
      role: 'admin',
      operator: 'ops',
    });
    expect(lines).toEqual([
      'ada@example.com  admin  active  Ada Lovelace',
      'ada@example.com is platform staff: admin.',
      'ada@example.com no longer has platform staff access.',
    ]);
  });

  it('prints why a staff change is refused, with exit code 1', async () => {
    const { deps, lines } = setup();
    vi.mocked(deps.staff!.grant).mockResolvedValueOnce({
      ok: false,
      error: validationError([
        { path: 'role', code: 'unknown_role', message: 'The role must be one of support.' },
      ]),
    });
    vi.mocked(deps.staff!.revoke).mockResolvedValueOnce({
      ok: false,
      error: notFoundError('Account'),
    });

    expect(await runPlatformCommand(['staff', 'grant', 'ada@example.com', 'owner'], deps)).toBe(1);
    expect(await runPlatformCommand(['staff', 'revoke', 'nobody@example.com'], deps)).toBe(1);

    expect(lines).toEqual(['role: The role must be one of support.', 'Account not found.']);
  });

  it('lists payments without an order and refunds without an answer', async () => {
    const { deps, lines } = setup();

    expect(await runPlatformCommand(['payments', 'stuck'], deps)).toBe(0);
    expect(lines).toEqual([
      `payment  ${STORE}  ${PAYMENT}  zarinpal, live, captured  2500000 IRR (minor units)  since ${AT.toISOString()}`,
      `refund   ${STORE}  ${encodeTypeId(ID_PREFIXES.order, orgId)}  ${encodeTypeId(ID_PREFIXES.refund, ada)}  since ${AT.toISOString()}`,
    ]);

    vi.mocked(deps.stuck!.payments).mockResolvedValueOnce([]);
    vi.mocked(deps.stuck!.refunds).mockResolvedValueOnce([]);
    lines.length = 0;
    expect(await runPlatformCommand(['payments', 'stuck'], deps)).toBe(0);
    expect(lines).toEqual(['Nothing is stuck.']);

    const without = setup({ stuck: undefined });
    expect(await runPlatformCommand(['payments', 'stuck'], without.deps)).toBe(1);
    expect(without.lines[0]).toContain('SYSTEM_DATABASE_URL');
  });

  it('records a payment that went back outside the platform, with the reason', async () => {
    const { deps, lines } = setup();
    const mark = (...rest: string[]) =>
      runPlatformCommand(['payments', 'mark-returned', ...rest], deps);

    expect(await mark('northwind', PAYMENT, '--reason', 'Paid back by card, case 7')).toBe(0);
    expect(deps.returned.markReturned).toHaveBeenCalledWith({
      storeId,
      sessionId: ada,
      reason: 'Paid back by card, case 7',
      operator: 'ops',
    });
    vi.mocked(deps.returned.markReturned).mockResolvedValueOnce({
      ok: false,
      error: appError('conflict', 'This payment was given back already.'),
    });
    expect(await mark('northwind', PAYMENT, '--reason', 'Again')).toBe(1);
    expect(await mark('northwind', PAYMENT)).toBe(2);
    expect(await mark('northwind', 'order_1', '--reason', 'x')).toBe(2);
    expect(await mark('nowhere', PAYMENT, '--reason', 'x')).toBe(1);
    expect(lines).toEqual([
      `${PAYMENT} is recorded as given back.`,
      'This payment was given back already.',
      'mark-returned needs --reason <text>: it is kept in the audit log.',
      'order_1 is not a payment (ps_…).',
      'No store is named "nowhere" (TypeID, handle or hostname).',
    ]);
  });

  it('needs the system role for staff commands', async () => {
    const { deps, lines } = setup({ staff: undefined });

    expect(await runPlatformCommand(['staff', 'list'], deps)).toBe(1);
    expect(lines).toEqual([
      'Staff commands need SYSTEM_DATABASE_URL, the address of the sb_system role.',
    ]);
  });

  it('prints its usage for anything else, with exit code 2', async () => {
    const { deps, lines } = setup();

    expect(await runPlatformCommand([], deps)).toBe(2);
    expect(await runPlatformCommand(['stores', 'delete', 'northwind'], deps)).toBe(2);
    expect(await runPlatformCommand(['staff', 'grant', 'ada@example.com'], deps)).toBe(2);

    expect(lines).toEqual([PLATFORM_USAGE, PLATFORM_USAGE, PLATFORM_USAGE]);
  });
});

describe('accounts reset-mfa (P7.5.1)', () => {
  it('takes the second factor off, with a reason', async () => {
    const { deps, lines } = setup();
    const args = ['accounts', 'reset-mfa', 'ada@example.com'];

    expect(await runPlatformCommand(args, deps)).toBe(2);
    expect(await runPlatformCommand([...args, '--reason', 'Called back, ID seen'], deps)).toBe(0);
    expect(
      await runPlatformCommand(['accounts', 'reset-mfa', 'x@example.com', '--reason', 'r'], deps),
    ).toBe(1);

    expect(deps.accounts.reset).toHaveBeenCalledWith({
      account: { email: 'ada@example.com' },
      reason: 'Called back, ID seen',
      operator: 'ops',
    });
    expect(lines.at(-1)).toContain('not found');
  });
});
