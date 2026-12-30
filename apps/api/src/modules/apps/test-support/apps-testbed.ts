// Apps over memory, for the unit tests of the apps module.
import { createHash } from 'node:crypto';

import type { Permission } from '@sb/contracts';
import { appError, createUuidV7Generator, err, manualClock, ok, type Uuid } from '@sb/core';

import type {
  AppAuditEntry,
  AppDependencies,
  AppRecord,
  AppUser,
  CodeRecord,
  InstallationRecord,
  ListingRecord,
  ListingText,
  TokenRecord,
} from '../application/app-ports.ts';
import { AppConsents, type AuthorizationInput } from '../application/app-consent.ts';
import { AppGrants } from '../application/app-grants.ts';
import { AppExtensions } from '../application/app-extensions.ts';
import { AppInstallations } from '../application/app-installations.ts';
import { AppListeners } from '../application/app-listeners.ts';
import { AppListings } from '../application/app-listings.ts';
import { type AppDefinition, OrganizationApps } from '../application/organization-apps.ts';

export const STORE = '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e0f' as Uuid;
export const OTHER_STORE = '0193a9c4-1a2b-7c3d-8e4f-0000000000ee' as Uuid;
export const ORGANIZATION = '0193a9c4-1a2b-7c3d-8e4f-0000000000a0' as Uuid;
export const OTHER_ORGANIZATION = '0193a9c4-1a2b-7c3d-8e4f-0000000000b0' as Uuid;
export const OWNER = '0193a9c4-1a2b-7c3d-8e4f-000000000001' as Uuid;

export const VERIFIER = 'v'.repeat(43);
export const CALLBACK = 'https://loyalty.example.com/callback';
export const MANAGER = { userId: OWNER, organizationId: ORGANIZATION };

export const DEFINITION: AppDefinition = {
  name: 'Loyalty',
  permissions: ['orders:read', 'products:read'],
  redirectUrls: [CALLBACK],
  embedUrl: 'https://loyalty.example.com/admin',
  events: { url: 'https://loyalty.example.com/events', topics: ['order.placed'] },
  extensions: [],
};

export const LISTING: ListingText = {
  tagline: 'Points for every order',
  description: 'Customers collect points with every order, and spend them on the next one.',
  category: 'marketing',
  installUrl: 'https://loyalty.example.com/install?plan=free',
  supportEmail: 'help@loyalty.example.com',
  privacyUrl: 'https://loyalty.example.com/privacy',
};

export const userWith = (...permissions: readonly Permission[]): AppUser => ({
  userId: OWNER,
  permissions: new Set<Permission>(permissions),
});

type Installed = InstallationRecord & { readonly uninstalledAt: Date | null };

export interface AppsBed {
  readonly clock: ReturnType<typeof manualClock>;
  readonly records: {
    readonly apps: Map<Uuid, AppRecord>;
    readonly audit: AppAuditEntry[];
    /** The oldest first. */
    listings: ListingRecord[];
    readonly installations: Map<Uuid, Installed>;
    codes: CodeRecord[];
    tokens: TokenRecord[];
  };
  readonly events: { readonly type: string; readonly installation: InstallationRecord }[];
  readonly plan: { included: boolean };
  /** The organizations with a partner profile. */
  readonly partners: Set<Uuid>;
  readonly deps: AppDependencies;
  readonly apps: OrganizationApps;
  readonly listings: AppListings;
  /** The marketplace has it, as staff would have accepted it. */
  readonly list: (app: AppRecord) => Promise<void>;
  readonly consents: AppConsents;
  readonly grants: AppGrants;
  readonly installations: AppInstallations;
  readonly extensions: AppExtensions;
  readonly listeners: AppListeners;
  /** A custom app of the store, registered. */
  readonly register: (
    changes?: Partial<AppDefinition & { readonly storeId: Uuid | null }>,
  ) => Promise<{ readonly app: AppRecord; readonly clientSecret: string }>;
  readonly request: (app: AppRecord, changes?: Partial<AuthorizationInput>) => AuthorizationInput;
  /** A code somebody agreed to. */
  readonly code: (
    app: AppRecord,
    user?: AppUser,
    changes?: Partial<AuthorizationInput>,
  ) => Promise<string>;
  /** The app trades it, and is installed. */
  readonly trade: (app: AppRecord, code: string) => Promise<void>;
}

const OPEN: readonly ListingRecord['status'][] = ['waiting', 'reviewing'];
const CURRENT: readonly ListingRecord['status'][] = [...OPEN, 'accepted'];

export const challengeOf = (verifier: string): string =>
  createHash('sha256').update(verifier).digest('base64url');

export function appsBed(): AppsBed {
  const clock = manualClock('2026-12-29T10:00:00.000Z');
  const records: AppsBed['records'] = {
    apps: new Map(),
    audit: [],
    listings: [],
    installations: new Map(),
    codes: [],
    tokens: [],
  };
  const events: AppsBed['events'] = [];
  const plan = { included: true };
  const partners = new Set<Uuid>();
  const organizations = new Map([
    [STORE, ORGANIZATION],
    [OTHER_STORE, OTHER_ORGANIZATION],
  ]);
  let made = 0;
  const hash = (token: string) => `hash of ${token}`;
  const there = () =>
    [...records.installations.values()].filter(({ uninstalledAt }) => uninstalledAt === null);
  const changeListings = (
    appId: Uuid,
    from: readonly ListingRecord['status'][],
    status: ListingRecord['status'],
  ): boolean => {
    let changed = false;
    records.listings = records.listings.map((listing) => {
      if (listing.appId !== appId || !from.includes(listing.status)) return listing;
      changed = true;
      return { ...listing, status };
    });
    return changed;
  };
  const installationsRepository = {
    list: () => Promise.resolve(there()),
    find: (id: Uuid) => Promise.resolve(there().find((one) => one.id === id) ?? null),
    ofApp: (appId: Uuid) => Promise.resolve(there().find((one) => one.appId === appId) ?? null),
    insert: (installation: InstallationRecord) => {
      records.installations.set(installation.id, { ...installation, uninstalledAt: null });
      return Promise.resolve();
    },
    update: (installation: InstallationRecord) => {
      records.installations.set(installation.id, { ...installation, uninstalledAt: null });
      return Promise.resolve();
    },
    uninstall: (id: Uuid, now: Date) => {
      const found = records.installations.get(id);
      if (found !== undefined) records.installations.set(id, { ...found, uninstalledAt: now });
      return Promise.resolve();
    },
    everyOne: (ids: readonly Uuid[]) =>
      Promise.resolve([...records.installations.values()].filter(({ id }) => ids.includes(id))),
  };
  const deps: AppDependencies = {
    clock,
    ids: createUuidV7Generator(),
    registry: {
      transaction: (work) =>
        work({
          apps: {
            find: (id) => Promise.resolve(records.apps.get(id) ?? null),
            findMany: (ids) =>
              Promise.resolve([...records.apps.values()].filter(({ id }) => ids.includes(id))),
            listOf: (organizationId) =>
              Promise.resolve(
                [...records.apps.values()].filter((app) => app.organizationId === organizationId),
              ),
            lock: () => Promise.resolve(),
            insert: (app) => {
              records.apps.set(app.id, app);
              return Promise.resolve();
            },
            update: (app) => {
              records.apps.set(app.id, app);
              return Promise.resolve();
            },
            delete: (id) => {
              records.apps.delete(id);
              return Promise.resolve();
            },
          },
          listings: {
            listOf: (organizationId, limit) =>
              Promise.resolve(
                records.listings
                  .filter((listing) => listing.organizationId === organizationId)
                  .toReversed()
                  .slice(0, limit),
              ),
            insert: (listing) => {
              records.listings.push(listing);
              return Promise.resolve();
            },
            replaceOpen: (appId) => {
              changeListings(appId, OPEN, 'replaced');
              return Promise.resolve();
            },
            withdraw: (appId) => Promise.resolve(changeListings(appId, CURRENT, 'withdrawn')),
            holdsName: (appId) =>
              Promise.resolve(
                records.listings.some(
                  (listing) => listing.appId === appId && CURRENT.includes(listing.status),
                ),
              ),
            listed: (appId) =>
              Promise.resolve(
                records.listings.find(
                  (listing) => listing.appId === appId && listing.status === 'accepted',
                ) ?? null,
              ),
            search: ({ after, limit }) =>
              Promise.resolve(
                records.listings
                  .filter(({ status }) => status === 'accepted')
                  .filter(({ id, name }) =>
                    after === null || name === after.name
                      ? after === null || id > after.id
                      : name > after.name,
                  )
                  .sort((a, b) => (`${a.name} ${a.id}` < `${b.name} ${b.id}` ? -1 : 1))
                  .slice(0, limit),
              ),
          },
          audit: (entry) => {
            records.audit.push(entry);
            return Promise.resolve();
          },
        }),
    },
    secrets: {
      create: (prefix) => {
        made += 1;
        const token = `${prefix}${String(made).padStart(43, '0')}`;
        return { token, hash: hash(token) };
      },
      hash,
      seal: (appId, secret) =>
        Promise.resolve({ ciphertext: Buffer.from(`${appId}|${secret}`), keyId: 'test' }),
      open: (appId, { ciphertext }) =>
        Promise.resolve(ciphertext.toString().replace(`${appId}|`, '')),
    },
    installations: () => installationsRepository,
    codes: () => ({
      insert: (code) => {
        records.codes.push(code);
        return Promise.resolve();
      },
      find: (codeHash) =>
        Promise.resolve(records.codes.find((code) => code.codeHash === codeHash) ?? null),
      markUsed: (id, now) => {
        records.codes = records.codes.map((code) =>
          code.id === id ? { ...code, usedAt: now } : code,
        );
        return Promise.resolve();
      },
      forget: (what) => {
        records.codes = records.codes.filter((code) =>
          'appId' in what ? code.appId !== what.appId : code.createdAt >= what.before,
        );
        return Promise.resolve();
      },
    }),
    tokens: () => ({
      insert: (tokens) => {
        records.tokens.push(...tokens);
        return Promise.resolve();
      },
      working: (tokenHash, now) => {
        const token = records.tokens.find(
          (one) => one.tokenHash === tokenHash && one.kind === 'access' && one.expiresAt > now,
        );
        const installation = there().find(({ id }) => id === token?.appInstallationId);
        return Promise.resolve(installation === undefined ? null : { installation });
      },
      findRefresh: (tokenHash) => {
        const token = records.tokens.find(
          (one) => one.tokenHash === tokenHash && one.kind === 'refresh',
        );
        const installation = there().find(({ id }) => id === token?.appInstallationId);
        return Promise.resolve(
          token === undefined || installation === undefined ? null : { token, installation },
        );
      },
      markReplaced: (id, now) => {
        records.tokens = records.tokens.map((token) =>
          token.id === id ? { ...token, replacedAt: now } : token,
        );
        return Promise.resolve();
      },
      end: (id) => {
        records.tokens = records.tokens.filter((token) => token.appInstallationId !== id);
        return Promise.resolve();
      },
      tidy: (id, now, keep) => {
        const alive = records.tokens.filter(
          (token) => token.appInstallationId !== id || token.expiresAt > now,
        );
        const newest = alive
          .filter((token) => token.appInstallationId === id && token.kind === 'access')
          .slice(-keep);
        records.tokens = alive.filter(
          (token) =>
            token.appInstallationId !== id || token.kind === 'refresh' || newest.includes(token),
        );
        return Promise.resolve();
      },
    }),
    assertIncluded: () =>
      Promise.resolve(
        plan.included ? ok(undefined) : err(appError('plan_limit_exceeded', 'Not in the plan.')),
      ),
    organizationOf: (storeId) => Promise.resolve(organizations.get(storeId) ?? null),
    developers: (ids) =>
      Promise.resolve(new Map(ids.map((id) => [id, { name: 'Example Ltd', websiteUrl: null }]))),
    announce: (type, installation) => {
      events.push({ type, installation });
      return Promise.resolve();
    },
  };
  const isPartner = (organizationId: Uuid) => Promise.resolve(partners.has(organizationId));
  const apps = new OrganizationApps({
    ...deps,
    isPartner,
  });
  const listings = new AppListings({ ...deps, isPartner });
  const consents = new AppConsents(deps);
  const grants = new AppGrants(deps, (_storeId, work) => work());
  const request: AppsBed['request'] = (app, changes = {}) => ({
    appId: app.id,
    redirectUri: CALLBACK,
    codeChallenge: challengeOf(VERIFIER),
    scope: '',
    state: 'xyz',
    ...changes,
  });
  return {
    clock,
    records,
    events,
    plan,
    partners,
    deps,
    apps,
    consents,
    grants,
    listings,
    trade: async (app, code) => {
      const given = { code, redirectUri: CALLBACK, verifier: VERIFIER };
      const traded = await grants.exchangeCode(app, given);
      if (!traded.ok) throw new Error(traded.error.description);
    },
    list: async (app) => {
      const sent = await listings.submit(MANAGER, app.id, LISTING);
      if (!sent.ok) throw new Error(sent.error.message);
      changeListings(app.id, ['accepted'], 'replaced');
      changeListings(app.id, ['waiting'], 'accepted');
    },
    installations: new AppInstallations(deps, 'https://admin.example.com'),
    extensions: new AppExtensions(deps),
    listeners: new AppListeners({ ...deps, installations: () => installationsRepository }),
    register: async (changes = {}) => {
      const created = await apps.create(MANAGER, { ...DEFINITION, storeId: STORE, ...changes });
      if (!created.ok) throw new Error(created.error.message);
      return created.value;
    },
    request,
    code: async (app, user = userWith(...app.permissions), changes = {}) => {
      const authorized = await consents.authorize(STORE, user, request(app, changes));
      if (!authorized.ok) throw new Error(authorized.error.message);
      return new URL(authorized.value.redirectUrl).searchParams.get('code') ?? '';
    },
  };
}
