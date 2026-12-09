// The demo organization (P1.9.2): two stores and a user for each store role, all signing in with
// DEMO_PASSWORD. It writes what creating an organization and its stores, inviting staff and
// provisioning would write (tenancy, domains, billing, inventory): a platform domain, a trial on the
// latest growth plan, the store's settings and counters, and its default location. No events are recorded: nothing subscribes to
// them in P1, and a seed has no request to answer. For local development and end-to-end tests only.
import type { Uuid } from '@sb/core';
import { desc, eq, isNull } from 'drizzle-orm';

import {
  domains,
  locations,
  organizationMembers,
  organizations,
  plans,
  roles,
  storeCounters,
  storeMembers,
  stores,
  storeSettings,
  subscriptions,
  users,
} from '../schema/index.ts';
import { defineSeed, type SeedStep } from './seed.ts';

// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password -- the published password of local demo accounts
export const DEMO_PASSWORD = 'storebuilder-demo';

/** DEMO_PASSWORD as Argon2id with the identity module's current parameters (m=19456, t=3, p=1). */
// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password -- the hash of the published demo password above
export const DEMO_PASSWORD_HASH =
  '$argon2id$v=19$m=19456,t=3,p=1$xFVFIO0rg7ouK2IEpINs2A$B7gpP3x8yakEUy74690R/Ao6BIL3jWUD0SGeR8vXcg4';

/** The organization's owner owns both stores; the others are staff of the first, by role key. */
export const DEMO_USERS = Object.freeze([
  { email: 'owner@demo.example', name: 'Olivia Owner', role: 'owner' },
  { email: 'admin@demo.example', name: 'Adam Admin', role: 'admin' },
  { email: 'catalog@demo.example', name: 'Cara Catalog', role: 'catalog_manager' },
  { email: 'fulfillment@demo.example', name: 'Felix Fulfillment', role: 'order_fulfiller' },
  { email: 'marketing@demo.example', name: 'Maya Marketing', role: 'marketer' },
  { email: 'design@demo.example', name: 'Dan Design', role: 'designer' },
  { email: 'analyst@demo.example', name: 'Ana Analyst', role: 'analyst' },
] as const);

export const DEMO_STORES = Object.freeze([
  {
    handle: 'demo-lamps',
    name: 'Demo Lamps',
    countryCode: 'US',
    currencyCode: 'USD',
    timezone: 'America/New_York',
    defaultLocale: 'en',
    weightUnit: 'lb',
  },
  {
    handle: 'demo-tees',
    name: 'Demo Tees',
    countryCode: 'DE',
    currencyCode: 'EUR',
    timezone: 'Europe/Berlin',
    defaultLocale: 'de',
    weightUnit: 'kg',
  },
  // The large store of testing strategy §7; the `large-catalog` step fills it.
  {
    handle: 'demo-large',
    name: 'Demo Large Store',
    countryCode: 'US',
    currencyCode: 'USD',
    timezone: 'America/Chicago',
    defaultLocale: 'en',
    weightUnit: 'lb',
  },
] as const);

const TRIAL_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
/** The single cell of v1 (system architecture §7.6). */
const CELL_ID = 'cell-1';

export interface DemoSeedSettings {
  /** Each store is served at `<handle>.<storesDomain>`, as the API's STORES_DOMAIN. */
  readonly storesDomain: string;
}

export function demoSeed({ storesDomain }: DemoSeedSettings): SeedStep {
  return defineSeed({
    name: 'demo-organization',
    async run({ db, clock, ids }) {
      const now = clock.now();
      // Drawn in a fixed order, so every run makes the same identifiers.
      const demoUsers = DEMO_USERS.map((user) => ({ ...user, id: ids.next() }));
      const organizationId = ids.next();
      const demoStores = DEMO_STORES.map((store) => ({ ...store, id: ids.next() }));
      const owner = demoUsers.find(({ role }) => role === 'owner');
      if (owner === undefined) throw new Error('The demo has no owner');

      await db.transaction(async (tx) => {
        const shared = await tx
          .select({ id: roles.id, key: roles.key })
          .from(roles)
          .where(isNull(roles.storeId));
        const roleId = (key: string): Uuid => {
          const found = shared.find((role) => role.key === key);
          if (found === undefined) throw new Error(`The ${key} role is not seeded: run db:migrate`);
          return found.id as Uuid;
        };
        const [growth] = await tx
          .select({ id: plans.id })
          .from(plans)
          .where(eq(plans.code, 'growth'))
          .orderBy(desc(plans.version))
          .limit(1);
        if (growth === undefined) throw new Error('The growth plan is not seeded: run db:migrate');

        await tx
          .insert(users)
          .values(
            demoUsers.map((user) => ({
              id: user.id,
              email: user.email,
              emailVerifiedAt: now,
              passwordHash: DEMO_PASSWORD_HASH,
              name: user.name,
              locale: 'en',
              status: 'active' as const,
              createdAt: now,
              updatedAt: now,
            })),
          )
          .onConflictDoNothing();
        await tx
          .insert(organizations)
          .values({
            id: organizationId,
            name: 'Demo Company',
            ownerUserId: owner.id,
            billingEmail: owner.email,
            countryCode: 'US',
            status: 'active',
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing();
        await tx
          .insert(organizationMembers)
          .values(
            demoUsers.map((user) => ({
              organizationId,
              userId: user.id,
              role: user.role === 'owner' ? ('owner' as const) : ('member' as const),
              createdAt: now,
            })),
          )
          .onConflictDoNothing();

        for (const [index, store] of demoStores.entries()) {
          const storeId = store.id;
          await tx
            .insert(stores)
            .values({
              id: storeId,
              organizationId,
              handle: store.handle,
              name: store.name,
              status: 'trial',
              countryCode: store.countryCode,
              currencyCode: store.currencyCode,
              timezone: store.timezone,
              defaultLocale: store.defaultLocale,
              cellId: CELL_ID,
              provisionedAt: now,
              statusChangedAt: now,
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoNothing();
          await tx
            .insert(domains)
            .values({
              storeId,
              hostname: `${store.handle}.${storesDomain}`,
              kind: 'platform',
              isPrimary: true,
              verificationStatus: 'verified',
              tlsStatus: 'active',
              verifiedAt: now,
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoNothing();
          await tx
            .insert(subscriptions)
            .values({
              storeId,
              planId: growth.id,
              status: 'trialing',
              trialEndsAt: new Date(now.getTime() + TRIAL_DAYS * DAY_MS),
              cancelAtPeriodEnd: false,
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoNothing();
          await tx
            .insert(storeSettings)
            .values({
              storeId,
              pricesIncludeTax: false,
              taxShipping: false,
              orderNumberPrefix: '#',
              orderNumberSuffix: '',
              weightUnit: store.weightUnit,
              isTestMode: true,
              storefrontPasswordEnabled: false,
              general: {},
              checkout: {},
              customerAccounts: {},
              seo: {},
              tracking: {},
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoNothing();
          await tx
            .insert(storeCounters)
            .values([
              { storeId, key: 'order_number', value: 1000 },
              { storeId, key: 'invoice_number', value: 0 },
            ])
            .onConflictDoNothing();
          // Inventory's provisioning step: the default location (P2.3.1); one per store.
          await tx
            .insert(locations)
            .values({
              storeId,
              name: 'Default location',
              isDefault: true,
              isActive: true,
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoNothing();
          // The owner owns every store; the staff work in the first one.
          const members = demoUsers
            .filter((user) => user.role === 'owner' || index === 0)
            .map((user) => ({
              storeId,
              userId: user.id,
              roleId: roleId(user.role),
              createdAt: now,
            }));
          await tx.insert(storeMembers).values(members).onConflictDoNothing();
        }
      });
    },
  });
}
