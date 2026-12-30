// What the tenancy use cases need (engineering standards §4.1). The adapters are in
// infrastructure/; unit tests use the in-memory ones of test-support/.
import type { AgreementKey } from './pending-agreements.ts';
import type { Entitlements } from '@sb/contracts';
import type { AppError, Clock, IdGenerator, Result, Uuid } from '@sb/core';

import type { ControlTransaction } from '../../../runtime/database/control-transaction.ts';
import type { NotificationDocument } from '../domain/notification-settings.ts';
import type { CheckoutDocument } from '../domain/checkout-settings.ts';
import type { InvoiceDocument } from '../domain/invoice-settings.ts';
import type { ReviewDocument } from '../domain/review-settings.ts';
import type { TrackingDocument } from '../domain/tracking-settings.ts';
import type { GeneralDocument, WeightUnit } from '../domain/general-settings.ts';
import type { StoreLifecycleChange, StoreStatus, StoreSuspender } from '../domain/lifecycle.ts';

export type OrganizationRole = 'owner' | 'admin' | 'member';

export interface Organization {
  readonly id: Uuid;
  readonly name: string;
  readonly billingEmail: string;
  readonly countryCode: string | null;
  readonly status: 'active' | 'suspended' | 'closed';
  /** Whoever works in its stores signs in with a second factor (IDN-009). */
  readonly mfaRequired: boolean;
  readonly createdAt: Date;
}

export interface OrganizationChanges {
  readonly name?: string | undefined;
  readonly billingEmail?: string | undefined;
  readonly countryCode?: string | null | undefined;
  readonly mfaRequired?: boolean | undefined;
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
  /** Who stopped it, while it is suspended; kept by a store that was closed then. */
  readonly suspendedBy: StoreSuspender | null;
  readonly statusChangedAt: Date;
  readonly createdAt: Date;
  /** A partner's store to build in: it never launches, and its trial has no end (ADR-027). */
  readonly isDevelopment: boolean;
}

/** What merchants see of a partner. */
export interface PartnerProfile {
  readonly name: string;
  readonly contactEmail: string;
  readonly websiteUrl: string | null;
}

export type PartnerRecord = PartnerProfile & { readonly createdAt: Date };

export interface StoreChanges {
  readonly name?: string | undefined;
  readonly timezone?: string | undefined;
  readonly defaultLocale?: string | undefined;
}

/** A role of `platform.roles`: a system role or preset (no store), or a store's own. */
export interface RoleRecord {
  readonly id: Uuid;
  readonly storeId: Uuid | null;
  readonly key: string;
  readonly name: string;
  /** Permission strings as stored; the application keeps those of the catalog. */
  readonly permissions: readonly string[];
}

/**
 * A user's ties to a store (system architecture §7.2): their role in the store's organization
 * and their role as a member of the store, either of which may be missing.
 */
export interface StoreMembership {
  readonly storeId: Uuid;
  readonly organizationId: Uuid;
  readonly organizationRole: OrganizationRole | null;
  readonly storeRole: RoleRecord | null;
  readonly storeStatus: StoreStatus;
  readonly mfaRequired: boolean;
}

/** A member of a store (`store_members`). */
export interface StoreMemberRecord {
  readonly storeId: Uuid;
  readonly userId: Uuid;
  readonly role: RoleRecord;
  readonly joinedAt: Date;
}

export interface OrganizationMemberRecord {
  readonly userId: Uuid;
  readonly role: OrganizationRole;
  readonly joinedAt: Date;
}

/** Where a page of invitations starts: after the one created at `createdAt` with `id`. */
interface InvitationPosition {
  readonly createdAt: Date;
  readonly id: Uuid;
}

/** A page of a list sorted newest first (API design §6.1). */
export interface InvitationPage {
  readonly limit: number;
  /** `null` for the first page. */
  readonly after: InvitationPosition | null;
}

export interface InvitationRecord {
  readonly id: Uuid;
  readonly organizationId: Uuid;
  readonly storeId: Uuid;
  readonly email: string;
  readonly roleId: Uuid;
  readonly invitedBy: Uuid | null;
  readonly sentAt: Date | null;
  readonly expiresAt: Date;
  readonly acceptedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly createdAt: Date;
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
    }
  | {
      /** Its name, time zone or language changed: what shoppers see of it (P3-WP9). */
      readonly type: 'store.updated';
      readonly store: Store;
      readonly occurredAt: Date;
    };

/**
 * An account-level entry of the audit log (security §12), recorded in the transaction of its
 * change. Store routes are audited by the endpoint interceptor instead (API design §5).
 */
export interface TenancyAuditEntry {
  readonly action:
    | 'organization.updated'
    | 'store.created'
    | 'invitation.accepted'
    | 'agreement.accepted'
    | 'partner.updated';
  /** The user who acted. */
  readonly userId: Uuid;
  /** `null` for what concerns the user alone. */
  readonly organizationId: Uuid | null;
  readonly storeId: Uuid | null;
  readonly resourceId: Uuid;
  /** What changed, never a secret nor an email address. */
  readonly summary?: Readonly<Record<string, string | readonly string[]>>;
  readonly occurredAt: Date;
}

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
    /** Locks the organization's row until the transaction ends: one store creation at a time. */
    lock(id: Uuid): Promise<void>;
  };
  readonly partners: {
    find(organizationId: Uuid): Promise<PartnerRecord | null>;
    /** Adds the profile, or changes it; when the organization became a partner stays. */
    save(organizationId: Uuid, profile: PartnerProfile, now: Date): Promise<PartnerRecord>;
  };
  readonly members: {
    add(member: {
      readonly organizationId: Uuid;
      readonly userId: Uuid;
      readonly role: OrganizationRole;
      readonly now: Date;
    }): Promise<void>;
    /** Adds the member unless the user is one already, whatever their role. */
    addIfAbsent(member: {
      readonly organizationId: Uuid;
      readonly userId: Uuid;
      readonly role: OrganizationRole;
      readonly now: Date;
    }): Promise<void>;
    roleOf(organizationId: Uuid, userId: Uuid): Promise<OrganizationRole | null>;
    /** The organization's members, oldest first. */
    list(organizationId: Uuid, limit: number): Promise<readonly OrganizationMemberRecord[]>;
    remove(organizationId: Uuid, userId: Uuid): Promise<void>;
    /** The user's ties to the store; `null` only when the store does not exist. */
    membershipIn(storeId: Uuid, userId: Uuid): Promise<StoreMembership | null>;
  };
  readonly roles: {
    /** The system roles and presets, which every store shares. */
    listShared(): Promise<readonly RoleRecord[]>;
    /** The roles a member of the store may be given: the shared ones and the store's own. */
    listAssignable(storeId: Uuid): Promise<readonly RoleRecord[]>;
    /** The role if a member of the store may be given it, else `null`. */
    findAssignable(storeId: Uuid, roleId: Uuid): Promise<RoleRecord | null>;
    /**
     * Waits for every other change to the store's roles and to who has them, until the transaction
     * ends: so that no role is deleted while it is given to somebody.
     */
    lock(storeId: Uuid): Promise<void>;
    insert(role: RoleRecord & { readonly storeId: Uuid }, now: Date): Promise<void>;
    update(role: RoleRecord & { readonly storeId: Uuid }, now: Date): Promise<void>;
    /** Whether a member or an open invitation has the role. */
    isInUse(storeId: Uuid, roleId: Uuid): Promise<boolean>;
    /** It stays for the invitations of the past that name it, and is given to nobody. */
    remove(storeId: Uuid, roleId: Uuid, now: Date): Promise<void>;
  };
  readonly storeMembers: {
    /** Adds the member unless the user is one already; true when this call added them. */
    addIfAbsent(member: {
      readonly storeId: Uuid;
      readonly userId: Uuid;
      readonly roleId: Uuid;
      readonly now: Date;
    }): Promise<boolean>;
    find(storeId: Uuid, userId: Uuid): Promise<StoreMemberRecord | null>;
    /** The store's members, oldest first. */
    list(storeId: Uuid, limit: number): Promise<readonly StoreMemberRecord[]>;
    count(storeId: Uuid): Promise<number>;
    /**
     * How many members hold the Owner role, their rows locked until the transaction ends, so
     * that concurrent changes cannot leave a store without an owner.
     */
    lockOwners(storeId: Uuid): Promise<number>;
    setRole(storeId: Uuid, userId: Uuid, roleId: Uuid): Promise<void>;
    remove(storeId: Uuid, userId: Uuid): Promise<void>;
    /** How many stores of the organization the user is a member of. */
    countInOrganization(organizationId: Uuid, userId: Uuid): Promise<number>;
  };
  readonly invitations: {
    /** `open_exists` when the address has an open invitation to the store. */
    insert(invitation: InvitationRecord): Promise<'created' | 'open_exists'>;
    /** The store's invitation, in any state. */
    find(storeId: Uuid, id: Uuid): Promise<InvitationRecord | null>;
    /** Any store's invitation, for the worker, which acts outside every store request. */
    findById(id: Uuid): Promise<InvitationRecord | null>;
    findByTokenHash(tokenHash: string): Promise<InvitationRecord | null>;
    /** Neither accepted nor revoked, newest first; `limit` of them after `page.after`. */
    listOpen(storeId: Uuid, page: InvitationPage): Promise<readonly InvitationRecord[]>;
    /** How many invitations are neither accepted nor revoked; expired ones can be resent. */
    countOpen(storeId: Uuid): Promise<number>;
    /** Sets a new expiry on an open invitation; false when it is not open. */
    renew(id: Uuid, expiresAt: Date, now: Date): Promise<boolean>;
    /** Replaces the link's token of an open invitation; false when it is not open. */
    setToken(id: Uuid, tokenHash: string, sentAt: Date): Promise<boolean>;
    revoke(id: Uuid, now: Date): Promise<boolean>;
    /** Marks an open invitation accepted; false when another request accepted or revoked it. */
    accept(id: Uuid, userId: Uuid, now: Date): Promise<boolean>;
  };
  readonly stores: {
    /** `handle_taken` when another store has the handle, without case. */
    insert(
      store: Store & { readonly cellId: string; readonly now: Date },
    ): Promise<'created' | 'handle_taken'>;
    /**
     * `null` also for one whose data was deleted. With `lock`, nobody else changes its status until
     * the transaction ends.
     */
    find(id: Uuid, options?: { readonly lock?: boolean }): Promise<Store | null>;
    /**
     * The stores the user enters (`entersStore`), oldest first: those of the organizations they
     * own or administer and those they are a member of, with both of their roles.
     */
    listForUser(
      userId: Uuid,
      limit: number,
    ): Promise<readonly (StoreMembership & { readonly store: Store })[]>;
    update(id: Uuid, changes: StoreChanges, now: Date): Promise<void>;
    setLifecycle(id: Uuid, change: StoreLifecycleChange): Promise<void>;
    /** Sets `launched_at` unless it is set; true when this call set it. */
    markLaunched(id: Uuid, now: Date): Promise<boolean>;
    /** Sets `provisioned_at` unless it is set; true when this call set it. */
    markProvisioned(id: Uuid, now: Date): Promise<boolean>;
    /** The organization's stores that are not closed, development stores apart. */
    openIdsOf(organizationId: Uuid): Promise<readonly Uuid[]>;
    /** Its development stores that are not closed. */
    countDevelopment(organizationId: Uuid): Promise<number>;
  };
  /** The billing module, through its public interface (system architecture §6.3). */
  readonly billing: {
    /** Starts the new store's trial (BIL-002), without an end for a development store. */
    startTrial(
      store: Pick<Store, 'id' | 'organizationId' | 'countryCode' | 'isDevelopment'>,
      now: Date,
    ): Promise<void>;
  };
  /** The domains module, through its public interface (system architecture §6.3). */
  readonly domains: {
    registerPlatform(storeId: Uuid, handle: string, now: Date): Promise<string>;
    primaryHostnames(storeIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, string>>;
  };
  readonly events: {
    record(event: TenancyEvent): Promise<void>;
  };
  readonly agreements: {
    /** What the user accepted for themselves, and anybody for the organizations. */
    listAccepted(userId: Uuid, organizationIds: readonly Uuid[]): Promise<readonly AgreementKey[]>;
    /** Records it; false when it was accepted already. */
    accept(
      agreement: AgreementKey & {
        readonly id: Uuid;
        readonly userId: Uuid;
        readonly ip: string;
        readonly userAgent: string | null;
        readonly now: Date;
      },
    ): Promise<boolean>;
  };
  readonly audit: {
    record(entry: TenancyAuditEntry): Promise<void>;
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
 * Other modules register theirs with `ProvisioningSteps` (inventory's default location; menus and a
 * theme later).
 */
export interface ProvisioningStep {
  readonly key: string;
  run(store: Store): Promise<void>;
}

/** The accounts of the identity module (its public interface), as tenancy needs them. */
export interface Accounts {
  byIds(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, AccountProfile>>;
  byEmail(email: string): Promise<AccountProfile | null>;
  /** The verified account of an invited address; `conflict` when the address has one. */
  registerInvited(input: {
    readonly email: string;
    readonly name: string;
    readonly password: string;
  }): Promise<Result<{ readonly userId: Uuid }, AppError>>;
}

export interface AccountProfile {
  readonly id: Uuid;
  readonly email: string;
  readonly name: string;
  readonly locale: string;
  readonly active: boolean;
  readonly emailVerified: boolean;
}

/** Opaque 256-bit tokens for invitation links; only their hash is stored. */
interface SecretTokens {
  create(): { readonly token: string; readonly hash: string };
  hash(token: string): string;
}

/**
 * Asks the worker to send an invitation's email; the request carries its identifier only, and
 * is made once the invitation is committed.
 */
export interface InvitationEmailRequests {
  request(invitationId: Uuid): Promise<void>;
}

export interface InvitationEmail {
  readonly to: string;
  readonly storeName: string;
  readonly inviterName: string | null;
  /** The language of the inviter, as the invited person may have no account. */
  readonly locale: string;
  readonly link: string;
}

export interface InvitationEmailSender {
  send(email: InvitationEmail): Promise<void>;
}

/** The admin page an invitation email links to. */
export interface InvitationLinks {
  acceptInvitation(token: string): string;
}

/** What tenancy reads of the billing module's `EntitlementsService`. */
export interface StoreEntitlementsReader {
  /** `stores.max` of an organization with these open stores. */
  organizationStoreLimit(openStoreIds: readonly Uuid[]): Promise<number | null>;
  /** `plan_limit_exceeded` when `adding` more would pass what the store's plan allows. */
  assertWithinLimit(
    storeId: Uuid,
    key: 'staff.max',
    used: number,
    adding?: number,
  ): Promise<Result<void, AppError>>;
  forStores(
    storeIds: readonly Uuid[],
  ): Promise<ReadonlyMap<Uuid, { readonly values: Entitlements }>>;
}

/** What tenancy reads of the platform module's `FeatureFlags`. */
export interface FlagsReader {
  evaluateAll(context: {
    readonly storeId?: Uuid;
    readonly userId?: Uuid;
  }): Promise<Readonly<Record<string, boolean>>>;
}

/** The general settings as `store_settings` holds them (TEN-005). */
export interface GeneralSettingsRecord extends GeneralDocument {
  readonly weightUnit: WeightUnit;
  readonly orderNumberPrefix: string;
  readonly orderNumberSuffix: string;
  readonly version: number;
}

/** Settings → Customer accounts (IDN-013), as `store_settings` holds them. */
export interface CustomerAccountsRecord {
  readonly enabled: boolean;
  readonly version: number;
}

/** Settings → Notifications (NTF-001), as `store_settings` holds them. */
export interface NotificationSettingsRecord extends NotificationDocument {
  readonly version: number;
}

/** Online store → Preferences (TEN-007), as `store_settings` holds them. */
export interface StorefrontSettingsRecord {
  /** Empty for the store's own name. */
  readonly homeTitle: string;
  readonly homeDescription: string;
  readonly isPasswordEnabled: boolean;
  /** `null` while no password was ever set. */
  readonly passwordHash: string | null;
  readonly version: number;
}

/** Settings → Tracking & consent (SFR-011, SFR-012), as `store_settings` holds them. */
export interface TrackingSettingsRecord extends TrackingDocument {
  readonly version: number;
}

/** Settings → Invoices (ORD-006), as `store_settings` holds them. */
export interface InvoiceSettingsRecord extends InvoiceDocument {
  readonly version: number;
}

/** What a store does with reviews (CAT-011), as `store_settings` holds it. */
export interface ReviewSettingsRecord extends ReviewDocument {
  readonly version: number;
}

/** Settings → Checkout (CHK-011), as `store_settings` holds them. */
export interface CheckoutSettingsRecord extends CheckoutDocument {
  readonly version: number;
}

/** Settings → Taxes (TAX-001, TAX-002), as `store_settings` holds them. */
export interface TaxSettingsRecord {
  readonly pricesIncludeTax: boolean;
  readonly taxShipping: boolean;
  readonly version: number;
}

/**
 * The settings row of the store of the current unit of work (`tenant.store_settings`), through a
 * tenant repository. Every change raises its version.
 */
export interface StoreSettingsRepository {
  /** `null` before provisioning has written the row. */
  readGeneral(): Promise<GeneralSettingsRecord | null>;
  /** Writes them while the row still has `expectedVersion`; `null` when it no longer has. */
  writeGeneral(
    settings: Omit<GeneralSettingsRecord, 'version'>,
    expectedVersion: number,
    now: Date,
  ): Promise<GeneralSettingsRecord | null>;
  /** `null` before provisioning has written the row. */
  readCustomerAccounts(): Promise<CustomerAccountsRecord | null>;
  /** Writes them while the row still has `expectedVersion`; `null` when it no longer has. */
  writeCustomerAccounts(
    settings: Omit<CustomerAccountsRecord, 'version'>,
    expectedVersion: number,
    now: Date,
  ): Promise<CustomerAccountsRecord | null>;
  /** `null` before provisioning has written the row. */
  readNotifications(): Promise<NotificationSettingsRecord | null>;
  /** `null` when the row has another version than `expectedVersion`. */
  writeNotifications(
    settings: Omit<NotificationSettingsRecord, 'version'>,
    expectedVersion: number,
    now: Date,
  ): Promise<NotificationSettingsRecord | null>;
  /** `null` before provisioning has written the row. */
  readStorefront(): Promise<StorefrontSettingsRecord | null>;
  /** Writes them while the row still has `expectedVersion`; `null` when it no longer has. */
  writeStorefront(
    settings: Omit<StorefrontSettingsRecord, 'version'>,
    expectedVersion: number,
    now: Date,
  ): Promise<StorefrontSettingsRecord | null>;
  /** Turns the storefront's password off, whatever the version: the store launches. */
  openStorefront(now: Date): Promise<void>;
  readTracking(): Promise<TrackingSettingsRecord | null>;
  /** `null` when the row has another version by now. */
  writeTracking(
    settings: TrackingDocument,
    expectedVersion: number,
    now: Date,
  ): Promise<TrackingSettingsRecord | null>;
  readInvoices(): Promise<InvoiceSettingsRecord | null>;
  /** `null` when the row has another version by now. */
  writeInvoices(
    settings: InvoiceDocument,
    expectedVersion: number,
    now: Date,
  ): Promise<InvoiceSettingsRecord | null>;
  readReviews(): Promise<ReviewSettingsRecord | null>;
  /** `null` when the row has another version by now. */
  writeReviews(
    settings: ReviewDocument,
    expectedVersion: number,
    now: Date,
  ): Promise<ReviewSettingsRecord | null>;
  readCheckout(): Promise<CheckoutSettingsRecord | null>;
  /** Writes them while the row still has `expectedVersion`; `null` when it no longer has. */
  writeCheckout(
    settings: CheckoutDocument,
    expectedVersion: number,
    now: Date,
  ): Promise<CheckoutSettingsRecord | null>;
  /** `null` before provisioning has written the row. */
  readTaxes(): Promise<TaxSettingsRecord | null>;
  /** Writes them while the row still has `expectedVersion`; `null` when it no longer has. */
  writeTaxes(
    settings: Omit<TaxSettingsRecord, 'version'>,
    expectedVersion: number,
    now: Date,
  ): Promise<TaxSettingsRecord | null>;
  /** Raises the version, for a change made to the general settings' fields on the store. */
  touch(now: Date): Promise<void>;
}

export interface TenancyDependencies {
  readonly store: TenancyStore;
  /** The settings of the store of the current unit of work; store routes run in one. */
  readonly settings: () => StoreSettingsRepository;
  readonly entitlements: StoreEntitlementsReader;
  readonly flags: FlagsReader;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** Run in order for each new store; `ProvisioningSteps` lets other modules add theirs. */
  readonly provisioning: Iterable<ProvisioningStep>;
  /** The cell new stores are placed in (system architecture §7.6). */
  readonly cellId: string;
  readonly accounts: Accounts;
  readonly tokens: SecretTokens;
  readonly invitationEmails: InvitationEmailRequests;
  readonly invitationSender: InvitationEmailSender;
  readonly links: InvitationLinks;
  /** Hashes and checks the storefront's password, as the identity module does accounts'. */
  readonly passwords: {
    hash(password: string): Promise<string>;
    verify(stored: string | null, password: string): Promise<boolean>;
  };
}
