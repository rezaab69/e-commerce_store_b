// In-memory adapters of the tenancy ports, for the use-case unit tests (testing strategy §7).
// Work runs without isolation or rollback; atomicity and constraints are proven by the
// integration tests against PostgreSQL.
import { createHash } from 'node:crypto';

import { type Entitlements, ROLE_DEFINITIONS, ROLE_KEYS } from '@sb/contracts';
import {
  appError,
  createUuidV7Generator,
  err,
  type IdGenerator,
  type ManualClock,
  manualClock,
  ok,
  type Uuid,
} from '@sb/core';

import type {
  AccountProfile,
  Accounts,
  GeneralSettingsRecord,
  InvitationEmail,
  InvitationRecord,
  Organization,
  OrganizationRole,
  PartnerRecord,
  ProvisioningStep,
  RoleRecord,
  Store,
  StoreMembership,
  StoreSettingsRepository,
  StorefrontSettingsRecord,
  TaxSettingsRecord,
  TenancyDependencies,
  TenancyAuditEntry,
  TenancyEvent,
  TenancyRepositories,
  TenancyStore,
} from '../application/ports.ts';
import {
  type NotificationDocument,
  readNotificationDocument,
} from '../domain/notification-settings.ts';
import { type CheckoutDocument, DEFAULT_CHECKOUT } from '../domain/checkout-settings.ts';
import { type InvoiceDocument, readInvoiceDocument } from '../domain/invoice-settings.ts';
import { readReviewDocument, type ReviewDocument } from '../domain/review-settings.ts';
import { readTrackingDocument, type TrackingDocument } from '../domain/tracking-settings.ts';
import { EMPTY_ADDRESS, unitSystemOf } from '../domain/general-settings.ts';
import { entersStore, OWNER } from '../domain/staff.ts';

interface MemberRow {
  readonly organizationId: Uuid;
  readonly userId: Uuid;
  readonly role: OrganizationRole;
  readonly joinedAt: Date;
}

interface StoreMemberRow {
  readonly storeId: Uuid;
  readonly userId: Uuid;
  readonly roleId: Uuid;
  readonly joinedAt: Date;
}

type InvitationRow = InvitationRecord & { readonly tokenHash: string | null };

function isOpen(row: InvitationRow): boolean {
  return row.acceptedAt === null && row.revokedAt === null;
}

class InMemoryTenancyStore implements TenancyStore {
  readonly organizations = new Map<Uuid, Organization & { readonly ownerUserId: Uuid }>();
  readonly members: MemberRow[] = [];
  storeMembers: StoreMemberRow[] = [];
  /** The seeded system roles and presets, then any a test adds. */
  readonly roles: RoleRecord[];
  readonly deletedRoles = new Set<Uuid>();
  readonly invitations = new Map<Uuid, InvitationRow>();
  readonly stores = new Map<Uuid, Store>();
  readonly partners = new Map<Uuid, PartnerRecord>();
  readonly hostnames = new Map<Uuid, string>();
  /** Stores whose trial was started, in order. */
  readonly trials: Uuid[] = [];
  readonly events: TenancyEvent[] = [];
  readonly audited: TenancyAuditEntry[] = [];
  readonly accepted: Parameters<TenancyRepositories['agreements']['accept']>[0][] = [];
  readonly #repositories: TenancyRepositories;

  constructor(ids: IdGenerator) {
    this.roles = ROLE_KEYS.map((key) => ({
      id: ids.next(),
      storeId: null,
      key,
      name: ROLE_DEFINITIONS[key].name,
      permissions: ROLE_DEFINITIONS[key].permissions,
    }));
    this.#repositories = this.#build();
  }

  role(key: string): RoleRecord {
    const found = this.roles.find((role) => role.storeId === null && role.key === key);
    if (found === undefined) throw new Error(`No role ${key}`);
    return found;
  }

  #membership(storeId: Uuid, userId: Uuid): StoreMembership | null {
    const store = this.stores.get(storeId);
    if (store === undefined) return null;
    const roleId = this.storeMembers.find(
      (row) => row.storeId === storeId && row.userId === userId,
    )?.roleId;
    return {
      storeId,
      organizationId: store.organizationId,
      organizationRole: this.#roleOf(store.organizationId, userId),
      mfaRequired: this.organizations.get(store.organizationId)?.mfaRequired ?? false,
      storeRole: this.roles.find((role) => role.id === roleId) ?? null,
      storeStatus: store.status,
    };
  }

  #storeMember(row: StoreMemberRow): {
    storeId: Uuid;
    userId: Uuid;
    joinedAt: Date;
    role: RoleRecord;
  } {
    const role = this.roles.find(({ id }) => id === row.roleId);
    if (role === undefined) throw new Error(`No role ${row.roleId}`);
    return { storeId: row.storeId, userId: row.userId, joinedAt: row.joinedAt, role };
  }

  #updateOpen(id: Uuid, change: (row: InvitationRow) => InvitationRow): Promise<boolean> {
    const row = this.invitations.get(id);
    if (row === undefined || !isOpen(row)) return Promise.resolve(false);
    this.invitations.set(id, change(row));
    return Promise.resolve(true);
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
    const { organizations, members, stores, hostnames, trials, events, audited } = this;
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
              ...(changes.mfaRequired === undefined ? {} : { mfaRequired: changes.mfaRequired }),
              ...(changes.countryCode === undefined ? {} : { countryCode: changes.countryCode }),
            });
          }
          return Promise.resolve();
        },
        lock: () => Promise.resolve(),
      },
      members: {
        add: ({ organizationId, userId, role, now }) => {
          members.push({ organizationId, userId, role, joinedAt: now });
          return Promise.resolve();
        },
        addIfAbsent: ({ organizationId, userId, role, now }) => {
          if (this.#roleOf(organizationId, userId) === null) {
            members.push({ organizationId, userId, role, joinedAt: now });
          }
          return Promise.resolve();
        },
        roleOf: (organizationId, userId) => Promise.resolve(this.#roleOf(organizationId, userId)),
        list: (organizationId, limit) =>
          Promise.resolve(
            members
              .filter((row) => row.organizationId === organizationId)
              .slice(0, limit)
              .map(({ userId, role, joinedAt }) => ({ userId, role, joinedAt })),
          ),
        remove: (organizationId, userId) => {
          const index = members.findIndex(
            (row) => row.organizationId === organizationId && row.userId === userId,
          );
          if (index >= 0) members.splice(index, 1);
          return Promise.resolve();
        },
        membershipIn: (storeId, userId) => Promise.resolve(this.#membership(storeId, userId)),
      },
      roles: {
        listShared: () => Promise.resolve(this.roles.filter((role) => role.storeId === null)),
        listAssignable: (storeId) =>
          Promise.resolve(
            this.roles.filter(
              (role) =>
                !this.deletedRoles.has(role.id) &&
                (role.storeId === null || role.storeId === storeId),
            ),
          ),
        findAssignable: (storeId, roleId) =>
          Promise.resolve(
            this.roles.find(
              (role) =>
                role.id === roleId &&
                !this.deletedRoles.has(role.id) &&
                (role.storeId === null || role.storeId === storeId),
            ) ?? null,
          ),
        lock: () => Promise.resolve(),
        insert: (role) => {
          this.roles.push(role);
          return Promise.resolve();
        },
        update: (role) => {
          this.roles.splice(
            this.roles.findIndex(({ id }) => id === role.id),
            1,
            role,
          );
          return Promise.resolve();
        },
        isInUse: (storeId, roleId) =>
          Promise.resolve(
            this.storeMembers.some((row) => row.storeId === storeId && row.roleId === roleId) ||
              [...this.invitations.values()].some(
                (row) =>
                  row.storeId === storeId &&
                  row.roleId === roleId &&
                  row.acceptedAt === null &&
                  row.revokedAt === null,
              ),
          ),
        remove: (_storeId, roleId) => {
          this.deletedRoles.add(roleId);
          return Promise.resolve();
        },
      },
      storeMembers: {
        addIfAbsent: ({ storeId, userId, roleId, now }) => {
          if (this.storeMembers.some((row) => row.storeId === storeId && row.userId === userId)) {
            return Promise.resolve(false);
          }
          this.storeMembers.push({ storeId, userId, roleId, joinedAt: now });
          return Promise.resolve(true);
        },
        count: (storeId) =>
          Promise.resolve(this.storeMembers.filter((row) => row.storeId === storeId).length),
        find: (storeId, userId) => {
          const row = this.storeMembers.find(
            (member) => member.storeId === storeId && member.userId === userId,
          );
          return Promise.resolve(row === undefined ? null : this.#storeMember(row));
        },
        list: (storeId, limit) =>
          Promise.resolve(
            this.storeMembers
              .filter((row) => row.storeId === storeId)
              .slice(0, limit)
              .map((row) => this.#storeMember(row)),
          ),
        lockOwners: (storeId) =>
          Promise.resolve(
            this.storeMembers.filter(
              (row) => row.storeId === storeId && this.#storeMember(row).role.key === OWNER,
            ).length,
          ),
        setRole: (storeId, userId, roleId) => {
          this.storeMembers = this.storeMembers.map((row) =>
            row.storeId === storeId && row.userId === userId ? { ...row, roleId } : row,
          );
          return Promise.resolve();
        },
        remove: (storeId, userId) => {
          this.storeMembers = this.storeMembers.filter(
            (row) => !(row.storeId === storeId && row.userId === userId),
          );
          return Promise.resolve();
        },
        countInOrganization: (organizationId, userId) =>
          Promise.resolve(
            this.storeMembers.filter(
              (row) =>
                row.userId === userId && stores.get(row.storeId)?.organizationId === organizationId,
            ).length,
          ),
      },
      invitations: {
        insert: (invitation) => {
          const open = [...this.invitations.values()].some(
            (row) =>
              row.storeId === invitation.storeId &&
              row.email.toLowerCase() === invitation.email.toLowerCase() &&
              isOpen(row),
          );
          if (open) return Promise.resolve('open_exists');
          this.invitations.set(invitation.id, { ...invitation, tokenHash: null });
          return Promise.resolve('created');
        },
        find: (storeId, id) => {
          const row = this.invitations.get(id);
          return Promise.resolve(row?.storeId === storeId ? row : null);
        },
        findById: (id) => Promise.resolve(this.invitations.get(id) ?? null),
        findByTokenHash: (tokenHash) =>
          Promise.resolve(
            [...this.invitations.values()].find((row) => row.tokenHash === tokenHash) ?? null,
          ),
        listOpen: (storeId, { limit, after }) =>
          Promise.resolve(
            [...this.invitations.values()]
              .filter((row) => row.storeId === storeId && isOpen(row))
              .toSorted(newestFirst)
              .filter((row) => after === null || newestFirst(row, after) > 0)
              .slice(0, limit),
          ),
        countOpen: (storeId) =>
          Promise.resolve(
            [...this.invitations.values()].filter((row) => row.storeId === storeId && isOpen(row))
              .length,
          ),
        renew: (id, expiresAt) => this.#updateOpen(id, (row) => ({ ...row, expiresAt })),
        setToken: (id, tokenHash, sentAt) =>
          this.#updateOpen(id, (row) => ({ ...row, tokenHash, sentAt })),
        revoke: (id, now) => this.#updateOpen(id, (row) => ({ ...row, revokedAt: now })),
        accept: (id, _userId, now) => this.#updateOpen(id, (row) => ({ ...row, acceptedAt: now })),
      },
      partners: {
        find: (organizationId) => Promise.resolve(this.partners.get(organizationId) ?? null),
        save: (organizationId, profile, now) => {
          const createdAt = this.partners.get(organizationId)?.createdAt ?? now;
          const saved = { ...profile, createdAt };
          this.partners.set(organizationId, saved);
          return Promise.resolve(saved);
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
              .sort(byCreation)
              .flatMap((store) => {
                const membership = this.#membership(store.id, userId);
                return membership !== null &&
                  entersStore(membership.organizationRole, membership.storeRole !== null)
                  ? [{ ...membership, store }]
                  : [];
              })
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
        markLaunched: (id, now) => {
          const row = stores.get(id);
          if (row?.launchedAt !== null) return Promise.resolve(false);
          stores.set(id, { ...row, launchedAt: now });
          return Promise.resolve(true);
        },
        markProvisioned: (id, now) => {
          const row = stores.get(id);
          if (row?.provisionedAt !== null) return Promise.resolve(false);
          stores.set(id, { ...row, provisionedAt: now });
          return Promise.resolve(true);
        },
        openIdsOf: (organizationId) =>
          Promise.resolve(
            [...stores.values()]
              .filter(
                (row) =>
                  row.organizationId === organizationId &&
                  row.status !== 'closed' &&
                  !row.isDevelopment,
              )
              .map((row) => row.id),
          ),
        countDevelopment: (organizationId) =>
          Promise.resolve(
            [...stores.values()].filter(
              (row) =>
                row.organizationId === organizationId &&
                row.status !== 'closed' &&
                row.isDevelopment,
            ).length,
          ),
      },
      billing: {
        startTrial: ({ id }) => {
          if (!trials.includes(id)) trials.push(id);
          return Promise.resolve();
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
      agreements: {
        listAccepted: (userId, organizationIds) =>
          Promise.resolve(
            this.accepted.filter(({ organizationId, userId: by }) =>
              organizationId === null ? by === userId : organizationIds.includes(organizationId),
            ),
          ),
        accept: (agreement) => {
          const { accepted } = this;
          const isNew = !accepted.some(
            ({ document, organizationId, userId, version }) =>
              document === agreement.document &&
              version === agreement.version &&
              organizationId === agreement.organizationId &&
              userId === agreement.userId,
          );
          if (isNew) accepted.push(agreement);
          return Promise.resolve(isNew);
        },
      },
      audit: {
        record: (entry) => {
          audited.push(entry);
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

/**
 * The settings rows of the stores, in memory. A store route runs in its store's unit of work;
 * a test opens one with `open`, which also writes the row provisioning would have written.
 */
class InMemoryStoreSettings {
  readonly rows = new Map<Uuid, GeneralSettingsRecord>();
  /** The stores whose customer accounts are off. */
  readonly off = new Set<Uuid>();
  /** The invoice settings of stores that changed them. */
  readonly invoices = new Map<Uuid, InvoiceDocument>();
  /** The settings of reviews of stores that changed them. */
  readonly reviews = new Map<Uuid, ReviewDocument>();
  /** The tracking settings of stores that changed them. */
  readonly trackings = new Map<Uuid, TrackingDocument>();
  /** The checkout settings of stores that changed them. */
  readonly checkouts = new Map<Uuid, CheckoutDocument>();
  /** The names of senders that were set. */
  readonly senders = new Map<Uuid, NotificationDocument>();
  #current: Uuid | null = null;

  open(storeId: Uuid, weightUnit: GeneralSettingsRecord['weightUnit'] = 'kg'): void {
    this.#current = storeId;
    if (this.rows.has(storeId)) return;
    this.rows.set(storeId, {
      contactEmail: '',
      legalName: '',
      address: EMPTY_ADDRESS,
      unitSystem: unitSystemOf(weightUnit),
      weightUnit,
      orderNumberPrefix: '#',
      orderNumberSuffix: '',
      version: 1,
    });
  }

  /** The repository of the open store, as `UnitOfWork.scope` gives it. */
  readonly taxes = new Map<Uuid, Omit<TaxSettingsRecord, 'version'>>();

  readonly storefronts = new Map<Uuid, Omit<StorefrontSettingsRecord, 'version'>>();

  #storefrontOf(storeId: Uuid): Omit<StorefrontSettingsRecord, 'version'> {
    return (
      this.storefronts.get(storeId) ?? {
        homeTitle: '',
        homeDescription: '',
        isPasswordEnabled: false,
        passwordHash: null,
      }
    );
  }

  #taxesOf(storeId: Uuid): Omit<TaxSettingsRecord, 'version'> {
    return this.taxes.get(storeId) ?? { pricesIncludeTax: false, taxShipping: false };
  }

  repository(): StoreSettingsRepository {
    const storeId = this.#current;
    if (storeId === null) throw new Error('No unit of work is open: call settings.open first');
    const rows = this.rows;
    return {
      readGeneral: () => Promise.resolve(rows.get(storeId) ?? null),
      writeGeneral: (settings, expectedVersion) => {
        const row = rows.get(storeId);
        if (row?.version !== expectedVersion) return Promise.resolve(null);
        const written = { ...settings, version: row.version + 1 };
        rows.set(storeId, written);
        return Promise.resolve(written);
      },
      readCustomerAccounts: () => {
        const row = rows.get(storeId);
        return Promise.resolve(
          row === undefined ? null : { enabled: !this.off.has(storeId), version: row.version },
        );
      },
      writeCustomerAccounts: ({ enabled }, expectedVersion) => {
        const row = rows.get(storeId);
        if (row?.version !== expectedVersion) return Promise.resolve(null);
        const version = row.version + 1;
        rows.set(storeId, { ...row, version });
        if (enabled) this.off.delete(storeId);
        else this.off.add(storeId);
        return Promise.resolve({ enabled, version });
      },
      readNotifications: () => {
        const row = rows.get(storeId);
        return Promise.resolve(
          row === undefined
            ? null
            : {
                ...(this.senders.get(storeId) ?? readNotificationDocument({})),
                version: row.version,
              },
        );
      },
      writeNotifications: (document, expectedVersion) => {
        const row = rows.get(storeId);
        if (row?.version !== expectedVersion) return Promise.resolve(null);
        const version = row.version + 1;
        rows.set(storeId, { ...row, version });
        this.senders.set(storeId, document);
        return Promise.resolve({ ...document, version });
      },
      readStorefront: () => {
        const row = rows.get(storeId);
        return Promise.resolve(
          row === undefined ? null : { ...this.#storefrontOf(storeId), version: row.version },
        );
      },
      writeStorefront: (settings, expectedVersion) => {
        const row = rows.get(storeId);
        if (row?.version !== expectedVersion) return Promise.resolve(null);
        const version = row.version + 1;
        rows.set(storeId, { ...row, version });
        this.storefronts.set(storeId, settings);
        return Promise.resolve({ ...settings, version });
      },
      openStorefront: () => {
        const settings = this.#storefrontOf(storeId);
        this.storefronts.set(storeId, { ...settings, isPasswordEnabled: false });
        return Promise.resolve();
      },
      readTracking: () => {
        const row = rows.get(storeId);
        if (row === undefined) return Promise.resolve(null);
        const document = this.trackings.get(storeId) ?? readTrackingDocument(null);
        return Promise.resolve({ ...document, version: row.version });
      },
      writeTracking: (settings, expectedVersion) => {
        const row = rows.get(storeId);
        if (row?.version !== expectedVersion) return Promise.resolve(null);
        const version = row.version + 1;
        rows.set(storeId, { ...row, version });
        this.trackings.set(storeId, settings);
        return Promise.resolve({ ...settings, version });
      },
      readInvoices: () => {
        const row = rows.get(storeId);
        if (row === undefined) return Promise.resolve(null);
        const document = this.invoices.get(storeId) ?? readInvoiceDocument(null);
        return Promise.resolve({ ...document, version: row.version });
      },
      writeInvoices: (settings, expectedVersion) => {
        const row = rows.get(storeId);
        if (row?.version !== expectedVersion) return Promise.resolve(null);
        const version = row.version + 1;
        rows.set(storeId, { ...row, version });
        this.invoices.set(storeId, settings);
        return Promise.resolve({ ...settings, version });
      },
      readReviews: () => {
        const row = rows.get(storeId);
        if (row === undefined) return Promise.resolve(null);
        const document = this.reviews.get(storeId) ?? readReviewDocument(null);
        return Promise.resolve({ ...document, version: row.version });
      },
      writeReviews: (settings, expectedVersion) => {
        const row = rows.get(storeId);
        if (row?.version !== expectedVersion) return Promise.resolve(null);
        const version = row.version + 1;
        rows.set(storeId, { ...row, version });
        this.reviews.set(storeId, settings);
        return Promise.resolve({ ...settings, version });
      },
      readCheckout: () => {
        const row = rows.get(storeId);
        if (row === undefined) return Promise.resolve(null);
        const document = this.checkouts.get(storeId) ?? DEFAULT_CHECKOUT;
        return Promise.resolve({ ...document, version: row.version });
      },
      writeCheckout: (settings, expectedVersion) => {
        const row = rows.get(storeId);
        if (row?.version !== expectedVersion) return Promise.resolve(null);
        const version = row.version + 1;
        rows.set(storeId, { ...row, version });
        this.checkouts.set(storeId, settings);
        return Promise.resolve({ ...settings, version });
      },
      readTaxes: () => {
        const row = rows.get(storeId);
        if (row === undefined) return Promise.resolve(null);
        return Promise.resolve({ ...this.#taxesOf(storeId), version: row.version });
      },
      writeTaxes: (settings, expectedVersion) => {
        const row = rows.get(storeId);
        if (row?.version !== expectedVersion) return Promise.resolve(null);
        const version = row.version + 1;
        rows.set(storeId, { ...row, version });
        this.taxes.set(storeId, settings);
        return Promise.resolve({ ...settings, version });
      },
      touch: () => {
        const row = rows.get(storeId);
        if (row !== undefined) rows.set(storeId, { ...row, version: row.version + 1 });
        return Promise.resolve();
      },
    };
  }
}

/** The identity module's accounts, in memory: tests add accounts with `add`. */
class InMemoryAccounts implements Accounts {
  readonly accounts = new Map<Uuid, AccountProfile>();
  readonly #ids: IdGenerator;

  constructor(ids: IdGenerator) {
    this.#ids = ids;
  }

  add(email: string, name = email.split('@')[0] ?? email, locale = 'en'): Uuid {
    const id = this.#ids.next();
    this.accounts.set(id, { id, email, name, locale, active: true, emailVerified: false });
    return id;
  }

  byIds(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, AccountProfile>> {
    return Promise.resolve(
      new Map(
        ids.flatMap((id) => {
          const account = this.accounts.get(id);
          return account === undefined ? [] : [[id, account] as const];
        }),
      ),
    );
  }

  byEmail(email: string): Promise<AccountProfile | null> {
    const wanted = email.trim().toLowerCase();
    return Promise.resolve(
      [...this.accounts.values()].find((account) => account.email.toLowerCase() === wanted) ?? null,
    );
  }

  async registerInvited(input: {
    readonly email: string;
    readonly name: string;
    readonly password: string;
  }) {
    if ((await this.byEmail(input.email)) !== null) {
      return {
        ok: false as const,
        error: appError('conflict', 'The address has an account.', {
          meta: { reason: 'account_exists' },
        }),
      };
    }
    const id = this.#ids.next();
    this.accounts.set(id, {
      id,
      email: input.email,
      name: input.name,
      locale: 'en',
      active: true,
      emailVerified: true,
    });
    return ok({ userId: id });
  }
}

/** Tokens derived from a counter, so tests can predict the link a sent email carries. */
class CountingTokens {
  #next = 0;

  create(): { token: string; hash: string } {
    this.#next += 1;
    const token = `token-${String(this.#next)}`;
    return { token, hash: this.hash(token) };
  }

  hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}

export interface TenancyTestbed {
  readonly deps: TenancyDependencies;
  readonly store: InMemoryTenancyStore;
  readonly clock: ManualClock;
  readonly steps: readonly [RecordingStep, RecordingStep];
  readonly accounts: InMemoryAccounts;
  readonly settings: InMemoryStoreSettings;
  /** Invitations whose email was requested, in order. */
  readonly requested: Uuid[];
  /** Invitation emails sent. */
  readonly sent: InvitationEmail[];
  /** What the fake billing module answers: `stores.max` of every organization. */
  readonly plan: { storesMax: number | null; staffMax: number };
}

/** The entitlements the fake billing module gives every store. */
export const TEST_ENTITLEMENTS: Entitlements = {
  'stores.max': 3,
  'staff.max': 5,
  'products.max': 10_000,
  'storage.max_bytes': 10_737_418_240,
  'themes.max_instances': 10,
  'domains.custom': true,
  'discounts.automatic': true,
  'checkout.abandoned_recovery': true,
  'analytics.reports': true,
  'api.access': false,
  'branding.remove_badge': false,
  transaction_fee_bps: 0,
  'support.level': 'standard',
};

/** Newest first, then by identifier, descending: the order of the invitation list. */
function newestFirst(
  a: { readonly createdAt: Date; readonly id: string },
  b: { readonly createdAt: Date; readonly id: string },
): number {
  const time = b.createdAt.getTime() - a.createdAt.getTime();
  return time === 0 ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0) : time;
}

export function tenancyTestbed(start = '2026-11-22T10:00:00.000Z'): TenancyTestbed {
  const clock = manualClock(start);
  const ids = createUuidV7Generator({ clock });
  const store = new InMemoryTenancyStore(ids);
  const steps = [new RecordingStep('settings'), new RecordingStep('counters')] as const;
  const accounts = new InMemoryAccounts(ids);
  const settings = new InMemoryStoreSettings();
  const requested: Uuid[] = [];
  const sent: InvitationEmail[] = [];
  const plan: { storesMax: number | null; staffMax: number } = {
    storesMax: 3,
    staffMax: 5,
  };
  return {
    deps: {
      store,
      settings: () => settings.repository(),
      entitlements: {
        organizationStoreLimit: () => Promise.resolve(plan.storesMax),
        assertWithinLimit: (_storeId, _key, used, adding = 1) =>
          Promise.resolve(
            used + adding <= plan.staffMax
              ? ok(undefined)
              : err(appError('plan_limit_exceeded', 'The plan has no room for more staff.')),
          ),
        forStores: (storeIds) =>
          Promise.resolve(new Map(storeIds.map((id) => [id, { values: TEST_ENTITLEMENTS }]))),
      },
      // One flag, on in every store and off outside them.
      flags: {
        evaluateAll: ({ storeId }) => Promise.resolve({ new_checkout: storeId !== undefined }),
      },
      clock,
      ids,
      provisioning: steps,
      cellId: 'cell-test',
      accounts,
      passwords: {
        hash: (password) => Promise.resolve(`hash of ${password}`),
        verify: (stored, password) => Promise.resolve(stored === `hash of ${password}`),
      },
      tokens: new CountingTokens(),
      invitationEmails: {
        request: (invitationId) => {
          requested.push(invitationId);
          return Promise.resolve();
        },
      },
      invitationSender: {
        send: (email) => {
          sent.push(email);
          return Promise.resolve();
        },
      },
      links: { acceptInvitation: (token) => `https://admin.test/accept-invitation#token=${token}` },
    },
    store,
    clock,
    steps,
    accounts,
    settings,
    requested,
    sent,
    plan,
  };
}
