// In-memory adapters of the tenancy ports, for the use-case unit tests (testing strategy §7).
// Work runs without isolation or rollback; atomicity and constraints are proven by the
// integration tests against PostgreSQL.
import { createUuidV7Generator, type ManualClock, manualClock, type Uuid } from '@sb/core';

import type {
  Organization,
  OrganizationRole,
  ProvisioningStep,
  Store,
  TenancyDependencies,
  TenancyEvent,
  TenancyRepositories,
  TenancyStore,
} from '../application/ports.ts';

interface MemberRow {
  readonly organizationId: Uuid;
  readonly userId: Uuid;
  readonly role: OrganizationRole;
}

interface StoreMemberRow {
  readonly storeId: Uuid;
  readonly userId: Uuid;
  readonly roleId: Uuid;
}

class InMemoryTenancyStore implements TenancyStore {
  readonly organizations = new Map<Uuid, Organization & { readonly ownerUserId: Uuid }>();
  readonly members: MemberRow[] = [];
  readonly storeMembers: StoreMemberRow[] = [];
  readonly stores = new Map<Uuid, Store>();
  readonly hostnames = new Map<Uuid, string>();
  readonly events: TenancyEvent[] = [];
  readonly #repositories: TenancyRepositories;

  constructor() {
    this.#repositories = this.#build();
  }

  transaction<T>(work: (repositories: TenancyRepositories) => Promise<T>): Promise<T> {
    return work(this.#repositories);
  }

  join<T>(
    _transaction: unknown,
    work: (repositories: TenancyRepositories) => Promise<T>,
  ): Promise<T> {
    return work(this.#repositories);
  }

  #roleOf(organizationId: Uuid, userId: Uuid): OrganizationRole | null {
    return (
      this.members.find((row) => row.organizationId === organizationId && row.userId === userId)
        ?.role ?? null
    );
  }

  #build(): TenancyRepositories {
    const { organizations, members, stores, hostnames, events } = this;
    const byCreation = <T extends { readonly createdAt: Date }>(a: T, b: T): number =>
      a.createdAt.getTime() - b.createdAt.getTime();
    return {
      organizations: {
        insert: (organization) => {
          organizations.set(organization.id, organization);
          return Promise.resolve();
        },
        find: (id) => Promise.resolve(organizations.get(id) ?? null),
        listForUser: (userId, limit) =>
          Promise.resolve(
            [...organizations.values()]
              .flatMap((organization) => {
                const role = this.#roleOf(organization.id, userId);
                return role === null ? [] : [{ ...organization, role }];
              })
              .sort(byCreation)
              .slice(0, limit),
          ),
        update: (id, changes) => {
          const row = organizations.get(id);
          if (row !== undefined) {
            organizations.set(id, {
              ...row,
              ...(changes.name === undefined ? {} : { name: changes.name }),
              ...(changes.billingEmail === undefined ? {} : { billingEmail: changes.billingEmail }),
              ...(changes.countryCode === undefined ? {} : { countryCode: changes.countryCode }),
            });
          }
          return Promise.resolve();
        },
      },
      members: {
        add: ({ organizationId, userId, role }) => {
          members.push({ organizationId, userId, role });
          return Promise.resolve();
        },
        roleOf: (organizationId, userId) => Promise.resolve(this.#roleOf(organizationId, userId)),
        accessTo: (storeId, userId) => {
          const store = stores.get(storeId);
          if (store === undefined) return Promise.resolve(null);
          const organizationRole = this.#roleOf(store.organizationId, userId);
          const storeRoleId =
            this.storeMembers.find((row) => row.storeId === storeId && row.userId === userId)
              ?.roleId ?? null;
          return Promise.resolve(
            organizationRole === null && storeRoleId === null
              ? null
              : { storeId, organizationRole, storeRoleId },
          );
        },
      },
      stores: {
        insert: (store) => {
          const taken = [...stores.values()].some(
            (row) => row.handle.toLowerCase() === store.handle.toLowerCase(),
          );
          if (taken) return Promise.resolve('handle_taken');
          stores.set(store.id, store);
          return Promise.resolve('created');
        },
        find: (id) => Promise.resolve(stores.get(id) ?? null),
        listForUser: (userId, limit) =>
          Promise.resolve(
            [...stores.values()]
              .filter((store) => this.#roleOf(store.organizationId, userId) !== null)
              .sort(byCreation)
              .slice(0, limit),
          ),
        update: (id, changes) => {
          const row = stores.get(id);
          if (row !== undefined) {
            stores.set(id, {
              ...row,
              ...(changes.name === undefined ? {} : { name: changes.name }),
              ...(changes.timezone === undefined ? {} : { timezone: changes.timezone }),
              ...(changes.defaultLocale === undefined
                ? {}
                : { defaultLocale: changes.defaultLocale }),
            });
          }
          return Promise.resolve();
        },
        setLifecycle: (id, change) => {
          const row = stores.get(id);
          if (row !== undefined) stores.set(id, { ...row, ...change });
          return Promise.resolve();
        },
        markProvisioned: (id, now) => {
          const row = stores.get(id);
          if (row?.provisionedAt !== null) return Promise.resolve(false);
          stores.set(id, { ...row, provisionedAt: now });
          return Promise.resolve(true);
        },
      },
      domains: {
        registerPlatform: (storeId, handle) => {
          const hostname = `${handle}.stores.test`;
          hostnames.set(storeId, hostname);
          return Promise.resolve(hostname);
        },
        primaryHostnames: (storeIds) =>
          Promise.resolve(
            new Map(
              storeIds.flatMap((id) => {
                const hostname = hostnames.get(id);
                return hostname === undefined ? [] : [[id, hostname] as const];
              }),
            ),
          ),
      },
      events: {
        record: (event) => {
          events.push(event);
          return Promise.resolve();
        },
      },
    };
  }
}

/** A provisioning step that records each store it ran for, and can be made to fail. */
class RecordingStep implements ProvisioningStep {
  readonly key: string;
  readonly ran: Uuid[] = [];
  failing = false;

  constructor(key: string) {
    this.key = key;
  }

  run(store: Store): Promise<void> {
    if (this.failing) return Promise.reject(new Error(`${this.key} failed`));
    this.ran.push(store.id);
    return Promise.resolve();
  }
}

export interface TenancyTestbed {
  readonly deps: TenancyDependencies;
  readonly store: InMemoryTenancyStore;
  readonly clock: ManualClock;
  readonly steps: readonly [RecordingStep, RecordingStep];
}

export function tenancyTestbed(start = '2026-11-22T10:00:00.000Z'): TenancyTestbed {
  const clock = manualClock(start);
  const store = new InMemoryTenancyStore();
  const steps = [new RecordingStep('settings'), new RecordingStep('counters')] as const;
  return {
    deps: {
      store,
      clock,
      ids: createUuidV7Generator({ clock }),
      provisioning: steps,
      cellId: 'cell-test',
    },
    store,
    clock,
    steps,
  };
}
