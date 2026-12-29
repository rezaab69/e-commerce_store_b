// The tenancy tables of the control plane (data model §3), through the runtime role. Domains are
// written by the domains module and events by the outbox, both in the same transaction.
import { storeCreated, storeStatusChanged, storeUpdated } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant, type Uuid } from '@sb/core';
import {
  legalAcceptances,
  invitations,
  organizationMembers,
  organizations,
  partners,
  roles,
  type RuntimeDatabase,
  storeMembers,
  stores,
} from '@sb/db';
import {
  and,
  asc,
  count,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import {
  asControlTransaction,
  type ControlTransaction,
} from '../../../runtime/database/control-transaction.ts';
import { recordPlatformAudit } from '../../../runtime/audit/audit-log.ts';
import { keysetAfter, keysetOrder } from '../../../runtime/database/keyset.ts';
import { recordEvent } from '../../../runtime/events/record-event.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { recordedActor } from '../../../runtime/tenant/store-context.ts';
import type { BillingSubscriptions } from '../../billing/index.ts';
import type { PlatformDomains } from '../../domains/index.ts';
import type {
  InvitationRecord,
  Organization,
  OrganizationRole,
  RoleRecord,
  Store,
  StoreMemberRecord,
  TenancyEvent,
  TenancyRepositories,
  TenancyStore,
} from '../application/ports.ts';
import type { AgreementKey } from '../application/pending-agreements.ts';
import { OWNER } from '../domain/staff.ts';

const organizationColumns = {
  id: organizations.id,
  name: organizations.name,
  billingEmail: organizations.billingEmail,
  mfaRequired: organizations.mfaRequired,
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
  suspendedBy: stores.suspendedBy,
  statusChangedAt: stores.statusChangedAt,
  createdAt: stores.createdAt,
  isDevelopment: stores.isDevelopment,
};

const partnerColumns = {
  name: partners.name,
  contactEmail: partners.contactEmail,
  websiteUrl: partners.websiteUrl,
  createdAt: partners.createdAt,
};

const roleColumns = {
  roleId: roles.id,
  roleStoreId: roles.storeId,
  roleKey: roles.key,
  roleName: roles.name,
  rolePermissions: roles.permissions,
};

const invitationColumns = {
  id: invitations.id,
  organizationId: invitations.organizationId,
  storeId: invitations.storeId,
  email: invitations.email,
  roleId: invitations.roleId,
  invitedBy: invitations.invitedBy,
  sentAt: invitations.sentAt,
  expiresAt: invitations.expiresAt,
  acceptedAt: invitations.acceptedAt,
  revokedAt: invitations.revokedAt,
  createdAt: invitations.createdAt,
};

interface RoleRow {
  readonly roleId: string;
  readonly roleStoreId: string | null;
  readonly roleKey: string;
  readonly roleName: string;
  readonly rolePermissions: string[];
}

// Verified boundary: these columns hold UUIDs this module wrote.
function asRole(row: RoleRow): RoleRecord {
  return {
    id: row.roleId as Uuid,
    storeId: row.roleStoreId as Uuid | null,
    key: row.roleKey,
    name: row.roleName,
    permissions: row.rolePermissions,
  };
}

/** A role from a left join: `null` when the user holds none. */
function asOptionalRole(row: {
  readonly [K in keyof RoleRow]: RoleRow[K] | null;
}): RoleRecord | null {
  const { roleId, roleKey, roleName, rolePermissions, roleStoreId } = row;
  if (roleId === null || roleKey === null || roleName === null || rolePermissions === null) {
    return null;
  }
  return asRole({ roleId, roleKey, roleName, rolePermissions, roleStoreId });
}

function asInvitation(
  row: Omit<InvitationRecord, 'id' | 'organizationId' | 'storeId' | 'roleId' | 'invitedBy'> & {
    readonly id: string;
    readonly organizationId: string;
    readonly storeId: string;
    readonly roleId: string;
    readonly invitedBy: string | null;
  },
): InvitationRecord {
  return {
    ...row,
    id: row.id as Uuid,
    organizationId: row.organizationId as Uuid,
    storeId: row.storeId as Uuid,
    roleId: row.roleId as Uuid,
    invitedBy: row.invitedBy as Uuid | null,
  };
}

/** `store_members` under an alias, for row locks. */
const lockedMembers = alias(storeMembers, 'locked_members');

/** Neither accepted nor revoked. */
const isOpen: SQL | undefined = and(isNull(invitations.acceptedAt), isNull(invitations.revokedAt));

/** The roles a member of the store may be given: the shared ones and the store's own. */
function assignableIn(storeId: Uuid): SQL | undefined {
  return and(isNull(roles.deletedAt), or(isNull(roles.storeId), eq(roles.storeId, storeId)));
}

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

type EventActor =
  | { readonly type: 'user' | 'staff' | 'app'; readonly id: Uuid }
  | { readonly type: 'system'; readonly id: null };

const SYSTEM: EventActor = { type: 'system', id: null };

/** What the store joins: a unit of work's transaction, and its actor when there is one. */
type JoinedUnits = Pick<UnitOfWork, 'controlTransaction'> & Partial<Pick<UnitOfWork, 'context'>>;

/** The person whose request changed the store, or the system outside a request. */
function actorOf(units: JoinedUnits): EventActor {
  // Outside a unit of work there is no actor to read, and `context` would throw.
  if (units.controlTransaction() === undefined || units.context === undefined) return SYSTEM;
  const { actor } = units.context;
  if (actor.kind !== 'user') return recordedActor(actor);
  return { type: actor.isSupport === true ? 'staff' : 'user', id: actor.userId };
}

/**
 * `store.created` and `store.status_changed` come from system work, not from a person's request:
 * provisioning finishing (in the worker or after the creating request) and lifecycle changes by
 * billing (P7). `store.updated` comes from a merchant's change of the store's profile or general
 * settings, inside the request's unit of work.
 */
function recordTenancyEvent(
  transaction: ControlTransaction,
  event: TenancyEvent,
  units: JoinedUnits,
): Promise<void> {
  const { store } = event;
  const storeId = encodeTypeId(ID_PREFIXES.store, store.id);
  const common = {
    aggregateId: store.id,
    storeId: store.id,
    actor: SYSTEM,
    occurredAt: event.occurredAt,
  } as const;
  switch (event.type) {
    case 'store.created':
      return recordEvent(transaction, storeCreated, {
        ...common,
        data: {
          storeId,
          organizationId: encodeTypeId(ID_PREFIXES.organization, store.organizationId),
          handle: store.handle,
        },
      });
    case 'store.status_changed':
      return recordEvent(transaction, storeStatusChanged, {
        ...common,
        data: { storeId, from: event.from, to: store.status },
      });
    case 'store.updated':
      return recordEvent(transaction, storeUpdated, {
        ...common,
        actor: actorOf(units),
        data: { storeId },
      });
  }
}

export class PostgresTenancyStore implements TenancyStore {
  readonly #db: RuntimeDatabase;
  readonly #domains: PlatformDomains;
  readonly #subscriptions: Pick<BillingSubscriptions, 'startTrial'>;
  readonly #units: JoinedUnits;

  /**
   * `units` gives the open control transaction to join, and the actor of its unit of work;
   * outside a request there is none.
   */
  constructor(
    db: RuntimeDatabase,
    domains: PlatformDomains,
    subscriptions: Pick<BillingSubscriptions, 'startTrial'>,
    units: JoinedUnits,
  ) {
    this.#db = db;
    this.#domains = domains;
    this.#subscriptions = subscriptions;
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

  async #storeMembersOf(
    tx: ControlTransaction,
    condition: SQL | undefined,
    limit: number,
  ): Promise<StoreMemberRecord[]> {
    const rows = await tx
      .select({
        storeId: storeMembers.storeId,
        userId: storeMembers.userId,
        joinedAt: storeMembers.createdAt,
        ...roleColumns,
      })
      .from(storeMembers)
      .innerJoin(roles, eq(roles.id, storeMembers.roleId))
      .where(condition)
      .orderBy(asc(storeMembers.createdAt), asc(storeMembers.id))
      .limit(limit);
    return rows.map((row) => ({
      storeId: row.storeId as Uuid,
      userId: row.userId as Uuid,
      joinedAt: row.joinedAt,
      role: asRole(row),
    }));
  }

  async #invitationWhere(
    tx: ControlTransaction,
    condition: SQL | undefined,
  ): Promise<InvitationRecord | null> {
    const [row] = await tx.select(invitationColumns).from(invitations).where(condition).limit(1);
    return row === undefined ? null : asInvitation(row);
  }

  /** Updates an open invitation; false when it is accepted, revoked or unknown. */
  async #updateOpen(
    tx: ControlTransaction,
    id: Uuid,
    changes: Partial<typeof invitations.$inferInsert>,
  ): Promise<boolean> {
    const updated = await tx
      .update(invitations)
      .set(changes)
      .where(and(eq(invitations.id, id), isOpen))
      .returning({ id: invitations.id });
    return updated.length > 0;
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
            mfaRequired: organization.mfaRequired,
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
              ...(changes.mfaRequired === undefined ? {} : { mfaRequired: changes.mfaRequired }),
              ...(changes.countryCode === undefined ? {} : { countryCode: changes.countryCode }),
              updatedAt: now,
            })
            .where(eq(organizations.id, id));
        },
        lock: async (id) => {
          await tx
            .select({ id: organizations.id })
            .from(organizations)
            .where(eq(organizations.id, id))
            .for('update');
        },
      },
      partners: {
        find: async (organizationId) => {
          const [row] = await tx
            .select(partnerColumns)
            .from(partners)
            .where(eq(partners.organizationId, organizationId));
          return row ?? null;
        },
        save: async (organizationId, profile, now) => {
          const [row] = await tx
            .insert(partners)
            .values({ ...profile, organizationId, createdAt: now, updatedAt: now })
            .onConflictDoUpdate({
              target: partners.organizationId,
              set: { ...profile, updatedAt: now },
            })
            .returning(partnerColumns);
          invariant(row !== undefined, 'A saved profile is there');
          return row;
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
        addIfAbsent: async (member) => {
          await tx
            .insert(organizationMembers)
            .values({
              organizationId: member.organizationId,
              userId: member.userId,
              role: member.role,
              createdAt: member.now,
            })
            .onConflictDoNothing({
              target: [organizationMembers.organizationId, organizationMembers.userId],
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
        list: async (organizationId, limit) => {
          const rows = await tx
            .select({
              userId: organizationMembers.userId,
              role: organizationMembers.role,
              joinedAt: organizationMembers.createdAt,
            })
            .from(organizationMembers)
            .where(eq(organizationMembers.organizationId, organizationId))
            .orderBy(asc(organizationMembers.createdAt), asc(organizationMembers.id))
            .limit(limit);
          return rows.map((row) => ({ ...row, userId: row.userId as Uuid }));
        },
        remove: async (organizationId, userId) => {
          await tx
            .delete(organizationMembers)
            .where(
              and(
                eq(organizationMembers.organizationId, organizationId),
                eq(organizationMembers.userId, userId),
              ),
            );
        },
        membershipIn: async (storeId, userId) => {
          const [row] = await tx
            .select({
              organizationId: stores.organizationId,
              storeStatus: stores.status,
              organizationRole: organizationMembers.role,
              mfaRequired: organizations.mfaRequired,
              ...roleColumns,
            })
            .from(stores)
            .innerJoin(organizations, eq(organizations.id, stores.organizationId))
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
            .leftJoin(roles, eq(roles.id, storeMembers.roleId))
            .where(and(eq(stores.id, storeId), isNull(stores.deletedAt)))
            .limit(1);
          if (row === undefined) return null;
          return {
            storeId,
            storeStatus: row.storeStatus,
            organizationId: row.organizationId as Uuid,
            organizationRole: row.organizationRole,
            mfaRequired: row.mfaRequired,
            storeRole: asOptionalRole(row),
          };
        },
      },
      roles: {
        listShared: async () => {
          const rows = await tx
            .select(roleColumns)
            .from(roles)
            .where(isNull(roles.storeId))
            .orderBy(asc(roles.createdAt), asc(roles.id));
          return rows.map(asRole);
        },
        listAssignable: async (storeId) => {
          const rows = await tx
            .select(roleColumns)
            .from(roles)
            .where(assignableIn(storeId))
            .orderBy(asc(roles.createdAt), asc(roles.id));
          return rows.map(asRole);
        },
        findAssignable: async (storeId, roleId) => {
          const [row] = await tx
            .select(roleColumns)
            .from(roles)
            .where(and(eq(roles.id, roleId), assignableIn(storeId)))
            .limit(1);
          return row === undefined ? null : asRole(row);
        },
        lock: async (storeId) => {
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${`roles:${storeId}`}, 0))`,
          );
        },
        insert: async ({ id, key, name, permissions, storeId }, now) => {
          await tx.insert(roles).values({
            id,
            storeId,
            key,
            name,
            permissions: [...permissions],
            isSystem: false,
            createdAt: now,
            updatedAt: now,
          });
        },
        update: async ({ id, name, permissions, storeId }, now) => {
          await tx
            .update(roles)
            .set({ name, permissions: [...permissions], updatedAt: now })
            .where(and(eq(roles.id, id), eq(roles.storeId, storeId)));
        },
        isInUse: async (storeId, roleId) => {
          const [member] = await tx
            .select({ id: storeMembers.id })
            .from(storeMembers)
            .where(and(eq(storeMembers.storeId, storeId), eq(storeMembers.roleId, roleId)))
            .limit(1);
          if (member !== undefined) return true;
          const [invitation] = await tx
            .select({ id: invitations.id })
            .from(invitations)
            .where(
              and(
                eq(invitations.storeId, storeId),
                eq(invitations.roleId, roleId),
                isNull(invitations.acceptedAt),
                isNull(invitations.revokedAt),
              ),
            )
            .limit(1);
          return invitation !== undefined;
        },
        remove: async (storeId, roleId, now) => {
          await tx
            .update(roles)
            .set({ deletedAt: now, updatedAt: now })
            .where(and(eq(roles.id, roleId), eq(roles.storeId, storeId)));
        },
      },
      storeMembers: {
        addIfAbsent: async (member) => {
          const added = await tx
            .insert(storeMembers)
            .values({
              storeId: member.storeId,
              userId: member.userId,
              roleId: member.roleId,
              createdAt: member.now,
            })
            .onConflictDoNothing({ target: [storeMembers.storeId, storeMembers.userId] })
            .returning({ id: storeMembers.id });
          return added.length > 0;
        },
        find: async (storeId, userId) => {
          const [row] = await this.#storeMembersOf(
            tx,
            and(eq(storeMembers.storeId, storeId), eq(storeMembers.userId, userId)),
            1,
          );
          return row ?? null;
        },
        list: (storeId, limit) =>
          this.#storeMembersOf(tx, eq(storeMembers.storeId, storeId), limit),
        count: async (storeId) => {
          const [row] = await tx
            .select({ total: count() })
            .from(storeMembers)
            .where(eq(storeMembers.storeId, storeId));
          return row?.total ?? 0;
        },
        lockOwners: async (storeId) => {
          // `FOR UPDATE OF` takes an unqualified name: the alias, not "platform"."store_members".
          // A concurrent change waits here, then counts the owners as they are after it.
          const owners = await tx
            .select({ id: lockedMembers.id })
            .from(lockedMembers)
            .innerJoin(roles, eq(roles.id, lockedMembers.roleId))
            .where(
              and(eq(lockedMembers.storeId, storeId), isNull(roles.storeId), eq(roles.key, OWNER)),
            )
            .for('update', { of: lockedMembers });
          return owners.length;
        },
        setRole: async (storeId, userId, roleId) => {
          await tx
            .update(storeMembers)
            .set({ roleId })
            .where(and(eq(storeMembers.storeId, storeId), eq(storeMembers.userId, userId)));
        },
        remove: async (storeId, userId) => {
          await tx
            .delete(storeMembers)
            .where(and(eq(storeMembers.storeId, storeId), eq(storeMembers.userId, userId)));
        },
        countInOrganization: async (organizationId, userId) => {
          const [row] = await tx
            .select({ total: count() })
            .from(storeMembers)
            .innerJoin(stores, eq(stores.id, storeMembers.storeId))
            .where(and(eq(stores.organizationId, organizationId), eq(storeMembers.userId, userId)));
          return row?.total ?? 0;
        },
      },
      invitations: {
        insert: async (invitation) => {
          const created = await tx
            .insert(invitations)
            .values({
              id: invitation.id,
              organizationId: invitation.organizationId,
              storeId: invitation.storeId,
              email: invitation.email,
              roleId: invitation.roleId,
              invitedBy: invitation.invitedBy,
              expiresAt: invitation.expiresAt,
              createdAt: invitation.createdAt,
              updatedAt: invitation.createdAt,
            })
            .onConflictDoNothing()
            .returning({ id: invitations.id });
          return created.length > 0 ? 'created' : 'open_exists';
        },
        find: (storeId, id) =>
          this.#invitationWhere(tx, and(eq(invitations.storeId, storeId), eq(invitations.id, id))),
        findById: (id) => this.#invitationWhere(tx, eq(invitations.id, id)),
        findByTokenHash: (tokenHash) =>
          this.#invitationWhere(tx, eq(invitations.tokenHash, tokenHash)),
        listOpen: async (storeId, { limit, after }) => {
          const sort = [invitations.createdAt, invitations.id];
          const rows = await tx
            .select(invitationColumns)
            .from(invitations)
            .where(
              and(
                eq(invitations.storeId, storeId),
                isOpen,
                keysetAfter(sort, 'desc', after === null ? null : [after.createdAt, after.id]),
              ),
            )
            .orderBy(...keysetOrder(sort, 'desc'))
            .limit(limit);
          return rows.map(asInvitation);
        },
        countOpen: async (storeId) => {
          const [row] = await tx
            .select({ total: count() })
            .from(invitations)
            .where(and(eq(invitations.storeId, storeId), isOpen));
          return row?.total ?? 0;
        },
        renew: (id, expiresAt, now) => this.#updateOpen(tx, id, { expiresAt, updatedAt: now }),
        setToken: (id, tokenHash, sentAt) =>
          this.#updateOpen(tx, id, { tokenHash, sentAt, updatedAt: sentAt }),
        revoke: (id, now) => this.#updateOpen(tx, id, { revokedAt: now, updatedAt: now }),
        accept: (id, userId, now) =>
          this.#updateOpen(tx, id, { acceptedAt: now, acceptedBy: userId, updatedAt: now }),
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
              isDevelopment: store.isDevelopment,
              statusChangedAt: store.statusChangedAt,
              createdAt: store.now,
              updatedAt: store.now,
            })
            .onConflictDoNothing({ target: stores.handle })
            .returning({ id: stores.id });
          return created === undefined ? 'handle_taken' : 'created';
        },
        find: async (id, { lock = false } = {}) => {
          const query = tx
            .select(storeColumns)
            .from(stores)
            .where(and(eq(stores.id, id), isNull(stores.deletedAt)))
            .limit(1);
          const [row] = await (lock ? query.for('update') : query);
          return row === undefined ? null : asStore(row);
        },
        listForUser: async (userId, limit) => {
          // `entersStore` of the domain: owners and admins of the organization, and members.
          const rows = await tx
            .select({
              ...storeColumns,
              organizationRole: organizationMembers.role,
              mfaRequired: organizations.mfaRequired,
              ...roleColumns,
            })
            .from(stores)
            .innerJoin(organizations, eq(organizations.id, stores.organizationId))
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
            .leftJoin(roles, eq(roles.id, storeMembers.roleId))
            .where(
              and(
                isNull(stores.deletedAt),
                or(
                  inArray(organizationMembers.role, ['owner', 'admin']),
                  isNotNull(storeMembers.id),
                ),
              ),
            )
            .orderBy(asc(stores.createdAt), asc(stores.id))
            .limit(limit);
          return rows.map((row) => {
            const store = asStore(row);
            return {
              store,
              storeId: store.id,
              organizationId: store.organizationId,
              organizationRole: row.organizationRole,
              mfaRequired: row.mfaRequired,
              storeRole: asOptionalRole(row),
              storeStatus: store.status,
            };
          });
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
              suspendedBy: change.suspendedBy,
              statusChangedAt: change.statusChangedAt,
              updatedAt: change.statusChangedAt,
            })
            .where(eq(stores.id, id));
        },
        markLaunched: async (id, now) => {
          const marked = await tx
            .update(stores)
            .set({ launchedAt: now, updatedAt: now })
            .where(and(eq(stores.id, id), isNull(stores.launchedAt)))
            .returning({ id: stores.id });
          return marked.length > 0;
        },
        markProvisioned: async (id, now) => {
          const marked = await tx
            .update(stores)
            .set({ provisionedAt: now, updatedAt: now })
            .where(and(eq(stores.id, id), isNull(stores.provisionedAt)))
            .returning({ id: stores.id });
          return marked.length > 0;
        },
        openIdsOf: async (organizationId) => {
          const rows = await tx
            .select({ id: stores.id })
            .from(stores)
            .where(
              and(
                eq(stores.organizationId, organizationId),
                ne(stores.status, 'closed'),
                eq(stores.isDevelopment, false),
              ),
            );
          return rows.map((row) => row.id as Uuid);
        },
        countDevelopment: async (organizationId) => {
          const [row] = await tx
            .select({ total: count() })
            .from(stores)
            .where(
              and(
                eq(stores.organizationId, organizationId),
                ne(stores.status, 'closed'),
                eq(stores.isDevelopment, true),
              ),
            );
          return row?.total ?? 0;
        },
      },
      billing: {
        startTrial: async ({ id, organizationId, countryCode, isDevelopment }, now) => {
          const [organization] = await tx
            .select({
              name: organizations.name,
              email: organizations.billingEmail,
              countryCode: organizations.countryCode,
            })
            .from(organizations)
            .where(eq(organizations.id, organizationId));
          invariant(organization !== undefined, 'A store has its organization');
          await this.#subscriptions.startTrial(tx, {
            storeId: id,
            organization: {
              ...organization,
              id: organizationId,
              countryCode: organization.countryCode ?? countryCode,
            },
            isDevelopment,
            now,
          });
        },
      },
      domains: {
        registerPlatform: (storeId, handle, now) => domains.register(tx, { storeId, handle, now }),
        primaryHostnames: (storeIds) => domains.primaryHostnames(tx, storeIds),
      },
      events: {
        record: (event) => recordTenancyEvent(tx, event, this.#units),
      },
      agreements: {
        listAccepted: async (userId, organizationIds) => {
          const { document, organizationId, version } = legalAcceptances;
          const rows = await tx
            .selectDistinct({ document, organizationId, version })
            .from(legalAcceptances)
            .where(
              or(
                and(eq(legalAcceptances.userId, userId), isNull(organizationId)),
                inArray(organizationId, [...organizationIds]),
              ),
            );
          // Verified boundary: UUID columns.
          return rows as readonly AgreementKey[];
        },
        accept: async ({ now, ...agreement }) => {
          const added = await tx
            .insert(legalAcceptances)
            .values({ ...agreement, acceptedAt: now })
            .onConflictDoNothing()
            .returning({ id: legalAcceptances.id });
          return added.length > 0;
        },
      },
      audit: {
        record: (entry) =>
          recordPlatformAudit(tx, {
            action: entry.action,
            actor: { type: 'user', id: entry.userId },
            resourceType: entry.action.slice(0, entry.action.indexOf('.')),
            resourceId: entry.resourceId,
            summary: entry.summary ?? {},
            organizationId: entry.organizationId,
            storeId: entry.storeId,
            occurredAt: entry.occurredAt,
          }),
      },
    };
  }
}
