// What the tenancy use cases need (engineering standards §4.1). The adapters are in
// infrastructure/; unit tests use the in-memory ones of test-support/.
import type { Clock, IdGenerator, Uuid } from '@sb/core';

import type { ControlTransaction } from '../../../runtime/database/control-transaction.ts';
import type { StoreLifecycleChange, StoreStatus } from '../domain/lifecycle.ts';

export type OrganizationRole = 'owner' | 'admin' | 'member';

export interface Organization {
  readonly id: Uuid;
  readonly name: string;
  readonly billingEmail: string;
  readonly countryCode: string | null;
  readonly status: 'active' | 'suspended' | 'closed';
  readonly createdAt: Date;
}

export interface OrganizationChanges {
  readonly name?: string | undefined;
  readonly billingEmail?: string | undefined;
  readonly countryCode?: string | null | undefined;
}

export interface Store {
  readonly id: Uuid;
  readonly organizationId: Uuid;
  readonly handle: string;
  readonly name: string;
  readonly status: StoreStatus;
  readonly countryCode: string;
  readonly currencyCode: string;
  readonly timezone: string;
  readonly defaultLocale: string;
  readonly provisionedAt: Date | null;
  readonly launchedAt: Date | null;
  readonly closedAt: Date | null;
  readonly statusChangedAt: Date;
  readonly createdAt: Date;
}

export interface StoreChanges {
  readonly name?: string | undefined;
  readonly timezone?: string | undefined;
  readonly defaultLocale?: string | undefined;
}

/**
 * A user's way into a store (system architecture §7.2): through the store's organization, with
 * the role there, or as a member of the store alone (`store_members`), or both.
 */
export interface StoreMembership {
  readonly storeId: Uuid;
  readonly organizationRole: OrganizationRole | null;
  readonly storeRoleId: Uuid | null;
}

/** A store with the hostname it is served at, as the Admin API shows it. */
export interface StoreView extends Store {
  readonly primaryDomain: string;
}

/** Events of the tenancy module (API design §11.2). */
export type TenancyEvent =
  | {
      readonly type: 'store.created';
      readonly store: Store;
      readonly occurredAt: Date;
    }
  | {
      readonly type: 'store.status_changed';
      readonly store: Store;
      readonly from: StoreStatus;
      readonly occurredAt: Date;
    };

export interface TenancyRepositories {
  readonly organizations: {
    insert(
      organization: Organization & { readonly ownerUserId: Uuid; readonly now: Date },
    ): Promise<void>;
    find(id: Uuid): Promise<Organization | null>;
    /** The user's organizations with the user's role, oldest first. */
    listForUser(
      userId: Uuid,
      limit: number,
    ): Promise<readonly (Organization & { readonly role: OrganizationRole })[]>;
    update(id: Uuid, changes: OrganizationChanges, now: Date): Promise<void>;
  };
  readonly members: {
    add(member: {
      readonly organizationId: Uuid;
      readonly userId: Uuid;
      readonly role: OrganizationRole;
      readonly now: Date;
    }): Promise<void>;
    roleOf(organizationId: Uuid, userId: Uuid): Promise<OrganizationRole | null>;
    /** `null` when the store does not exist or the user is not a member of it. */
    accessTo(storeId: Uuid, userId: Uuid): Promise<StoreMembership | null>;
  };
  readonly stores: {
    /** `handle_taken` when another store has the handle, without case. */
    insert(
      store: Store & { readonly cellId: string; readonly now: Date },
    ): Promise<'created' | 'handle_taken'>;
    find(id: Uuid): Promise<Store | null>;
    /** The stores of the user's organizations, oldest first. */
    listForUser(userId: Uuid, limit: number): Promise<readonly Store[]>;
    update(id: Uuid, changes: StoreChanges, now: Date): Promise<void>;
    setLifecycle(id: Uuid, change: StoreLifecycleChange): Promise<void>;
    /** Sets `provisioned_at` unless it is set; true when this call set it. */
    markProvisioned(id: Uuid, now: Date): Promise<boolean>;
  };
  /** The domains module, through its public interface (system architecture §6.3). */
  readonly domains: {
    registerPlatform(storeId: Uuid, handle: string, now: Date): Promise<string>;
    primaryHostnames(storeIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, string>>;
  };
  readonly events: {
    record(event: TenancyEvent): Promise<void>;
  };
}

export interface TenancyStore {
  /** Runs `work` in a new transaction. */
  transaction<T>(work: (repositories: TenancyRepositories) => Promise<T>): Promise<T>;
  /** Runs `work` in a transaction another module opened, such as sign-up's. */
  join<T>(
    transaction: ControlTransaction,
    work: (repositories: TenancyRepositories) => Promise<T>,
  ): Promise<T>;
}

/**
 * One step of provisioning (P1.2.4): creates part of a new store's own data, in the store's
 * tenant transaction. Steps are idempotent, so the pipeline can run again after a failure.
 * Later phases add theirs (location, menus, theme).
 */
export interface ProvisioningStep {
  readonly key: string;
  run(store: Store): Promise<void>;
}

export interface TenancyDependencies {
  readonly store: TenancyStore;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly provisioning: readonly ProvisioningStep[];
  /** The cell new stores are placed in (system architecture §7.6). */
  readonly cellId: string;
}
