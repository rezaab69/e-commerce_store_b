// The tenancy tables of the control plane (data model §3), through the runtime role. Domains are
// written by the domains module and events by the outbox, both in the same transaction.
import type { Uuid } from '@sb/core';
import {
  organizationMembers,
  organizations,
  type RuntimeDatabase,
  storeMembers,
  stores,
} from '@sb/db';
import { and, asc, eq, isNull } from 'drizzle-orm';

import {
  asControlTransaction,
  type ControlTransaction,
} from '../../../runtime/database/control-transaction.ts';
import { recordEvent } from '../../../runtime/database/outbox.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { PlatformDomains } from '../../domains/index.ts';
import type {
  Organization,
  OrganizationRole,
  Store,
  TenancyEvent,
  TenancyRepositories,
  TenancyStore,
} from '../application/ports.ts';

const organizationColumns = {
  id: organizations.id,
  name: organizations.name,
  billingEmail: organizations.billingEmail,
  countryCode: organizations.countryCode,
  status: organizations.status,
  createdAt: organizations.createdAt,
};

const storeColumns = {
  id: stores.id,
  organizationId: stores.organizationId,
  handle: stores.handle,
  name: stores.name,
  status: stores.status,
  countryCode: stores.countryCode,
  currencyCode: stores.currencyCode,
  timezone: stores.timezone,
  defaultLocale: stores.defaultLocale,
  provisionedAt: stores.provisionedAt,
  launchedAt: stores.launchedAt,
  closedAt: stores.closedAt,
  statusChangedAt: stores.statusChangedAt,
  createdAt: stores.createdAt,
};

// Verified boundary: these columns hold UUIDs this module wrote.
function asOrganization(row: Omit<Organization, 'id'> & { readonly id: string }): Organization {
  return { ...row, id: row.id as Uuid };
}

function asStore(
  row: Omit<Store, 'id' | 'organizationId'> & {
    readonly id: string;
    readonly organizationId: string;
  },
): Store {
  return { ...row, id: row.id as Uuid, organizationId: row.organizationId as Uuid };
}

function eventOf(event: TenancyEvent): Parameters<typeof recordEvent>[1] {
  const { store } = event;
  const common = {
    version: 1,
    aggregateType: 'store',
    aggregateId: store.id,
    storeId: store.id,
    occurredAt: event.occurredAt,
  };
  return event.type === 'store.created'
    ? {
        ...common,
        type: event.type,
        payload: { organizationId: store.organizationId, handle: store.handle },
      }
    : { ...common, type: event.type, payload: { from: event.from, to: store.status } };
}

export class PostgresTenancyStore implements TenancyStore {
  readonly #db: RuntimeDatabase;
  readonly #domains: PlatformDomains;
  readonly #units: UnitOfWork;

  constructor(db: RuntimeDatabase, domains: PlatformDomains, units: UnitOfWork) {
    this.#db = db;
    this.#domains = domains;
    this.#units = units;
  }

  /** In a store request, the work joins its unit of work: one connection per request. */
  transaction<T>(work: (repositories: TenancyRepositories) => Promise<T>): Promise<T> {
    const open = this.#units.controlTransaction();
    if (open !== undefined) return work(this.#repositories(open));
    return this.#db.transaction((tx) => work(this.#repositories(asControlTransaction(tx))));
  }

  join<T>(
    transaction: ControlTransaction,
    work: (repositories: TenancyRepositories) => Promise<T>,
  ): Promise<T> {
    return work(this.#repositories(transaction));
  }

  #repositories(tx: ControlTransaction): TenancyRepositories {
    const domains = this.#domains;
    return {
      organizations: {
        insert: async (organization) => {
          await tx.insert(organizations).values({
            id: organization.id,
            name: organization.name,
            ownerUserId: organization.ownerUserId,
            billingEmail: organization.billingEmail,
            countryCode: organization.countryCode,
            status: organization.status,
            createdAt: organization.now,
            updatedAt: organization.now,
          });
        },
        find: async (id) => {
          const [row] = await tx
            .select(organizationColumns)
            .from(organizations)
            .where(eq(organizations.id, id))
            .limit(1);
          return row === undefined ? null : asOrganization(row);
        },
        listForUser: async (userId, limit) => {
          const rows = await tx
            .select({ ...organizationColumns, role: organizationMembers.role })
            .from(organizationMembers)
            .innerJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
            .where(eq(organizationMembers.userId, userId))
            .orderBy(asc(organizations.createdAt), asc(organizations.id))
            .limit(limit);
          return rows.map((row) => ({ ...asOrganization(row), role: row.role }));
        },
        update: async (id, changes, now) => {
          await tx
            .update(organizations)
            .set({
              ...(changes.name === undefined ? {} : { name: changes.name }),
              ...(changes.billingEmail === undefined ? {} : { billingEmail: changes.billingEmail }),
              ...(changes.countryCode === undefined ? {} : { countryCode: changes.countryCode }),
              updatedAt: now,
            })
            .where(eq(organizations.id, id));
        },
      },
      members: {
        add: async (member) => {
          await tx.insert(organizationMembers).values({
            organizationId: member.organizationId,
            userId: member.userId,
            role: member.role,
            createdAt: member.now,
          });
        },
        roleOf: async (organizationId, userId): Promise<OrganizationRole | null> => {
          const [row] = await tx
            .select({ role: organizationMembers.role })
            .from(organizationMembers)
            .where(
              and(
                eq(organizationMembers.organizationId, organizationId),
                eq(organizationMembers.userId, userId),
              ),
            )
            .limit(1);
          return row?.role ?? null;
        },
        accessTo: async (storeId, userId) => {
          const [row] = await tx
            .select({
              organizationRole: organizationMembers.role,
              storeRoleId: storeMembers.roleId,
            })
            .from(stores)
            .leftJoin(
              organizationMembers,
              and(
                eq(organizationMembers.organizationId, stores.organizationId),
                eq(organizationMembers.userId, userId),
              ),
            )
            .leftJoin(
              storeMembers,
              and(eq(storeMembers.storeId, stores.id), eq(storeMembers.userId, userId)),
            )
            .where(eq(stores.id, storeId))
            .limit(1);
          if (row === undefined || (row.organizationRole === null && row.storeRoleId === null)) {
            return null;
          }
          return {
            storeId,
            organizationRole: row.organizationRole,
            // Verified boundary: the column holds the UUID of a role.
            storeRoleId: row.storeRoleId as Uuid | null,
          };
        },
      },
      stores: {
        insert: async (store) => {
          const [created] = await tx
            .insert(stores)
            .values({
              id: store.id,
              organizationId: store.organizationId,
              handle: store.handle,
              name: store.name,
              status: store.status,
              countryCode: store.countryCode,
              currencyCode: store.currencyCode,
              timezone: store.timezone,
              defaultLocale: store.defaultLocale,
              cellId: store.cellId,
              statusChangedAt: store.statusChangedAt,
              createdAt: store.now,
              updatedAt: store.now,
            })
            .onConflictDoNothing({ target: stores.handle })
            .returning({ id: stores.id });
          return created === undefined ? 'handle_taken' : 'created';
        },
        find: async (id) => {
          const [row] = await tx
            .select(storeColumns)
            .from(stores)
            .where(eq(stores.id, id))
            .limit(1);
          return row === undefined ? null : asStore(row);
        },
        listForUser: async (userId, limit) => {
          const rows = await tx
            .select(storeColumns)
            .from(stores)
            .innerJoin(
              organizationMembers,
              eq(organizationMembers.organizationId, stores.organizationId),
            )
            .where(eq(organizationMembers.userId, userId))
            .orderBy(asc(stores.createdAt), asc(stores.id))
            .limit(limit);
          return rows.map(asStore);
        },
        update: async (id, changes, now) => {
          await tx
            .update(stores)
            .set({
              ...(changes.name === undefined ? {} : { name: changes.name }),
              ...(changes.timezone === undefined ? {} : { timezone: changes.timezone }),
              ...(changes.defaultLocale === undefined
                ? {}
                : { defaultLocale: changes.defaultLocale }),
              updatedAt: now,
            })
            .where(eq(stores.id, id));
        },
        setLifecycle: async (id, change) => {
          await tx
            .update(stores)
            .set({
              status: change.status,
              closedAt: change.closedAt,
              statusChangedAt: change.statusChangedAt,
              updatedAt: change.statusChangedAt,
            })
            .where(eq(stores.id, id));
        },
        markProvisioned: async (id, now) => {
          const marked = await tx
            .update(stores)
            .set({ provisionedAt: now, updatedAt: now })
            .where(and(eq(stores.id, id), isNull(stores.provisionedAt)))
            .returning({ id: stores.id });
          return marked.length > 0;
        },
      },
      domains: {
        registerPlatform: (storeId, handle, now) => domains.register(tx, { storeId, handle, now }),
        primaryHostnames: (storeIds) => domains.primaryHostnames(tx, storeIds),
      },
      events: {
        record: (event) => recordEvent(tx, eventOf(event)),
      },
    };
  }
}
