// What the console looks up (P7.4.2; PLT-001): organizations, stores and accounts across every
// customer. These are control-plane reads that the runtime role may make; what a store sells and to
// whom is behind row-level security and is not among them. The endpoint interceptor records every
// look in the audit log.
import {
  ENTITLEMENT_KEYS,
  type EntitlementKey,
  Entitlements,
  type PlatformRole,
  type STORE_STATUSES,
  type SUBSCRIPTION_STATUSES,
} from '@sb/contracts';
import { type Clock, decodeTypeId, type Uuid } from '@sb/core';
import {
  billingCredits,
  billingInvoices,
  domains,
  entitlementOverrides,
  organizationMembers,
  organizations,
  plans,
  platformStaff,
  roles,
  type RuntimeDatabase,
  sessions,
  storeMembers,
  stores,
  subscriptions,
  userMfa,
  users,
} from '@sb/db';
import {
  type AnyColumn,
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  isNotNull,
  isNull,
  ne,
  or,
  type SQL,
  sql,
  sum,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { deletionAt } from '../../modules/tenancy/domain/lifecycle.ts';

const SEARCH_LIMIT = 50;
/** Of the members, stores, hostnames and invoices on one page. */
const DETAIL_LIMIT = 100;
const INVOICE_LIMIT = 12;

type StoreStatus = (typeof STORE_STATUSES)[number];

export interface OrganizationRow {
  readonly id: Uuid;
  readonly name: string;
  readonly status: string;
  readonly ownerEmail: string;
  readonly storeCount: number;
  readonly createdAt: Date;
}

export interface StoreRow {
  readonly id: Uuid;
  readonly handle: string;
  readonly name: string;
  readonly status: StoreStatus;
  readonly organizationName: string;
  readonly planCode: string | null;
  readonly createdAt: Date;
}

export interface UserRow {
  readonly id: Uuid;
  readonly email: string;
  readonly name: string;
  readonly status: string;
  readonly createdAt: Date;
  readonly lastSignInAt: Date | null;
}

export interface Person {
  readonly userId: Uuid;
  readonly email: string;
  readonly name: string;
  readonly role: string;
}

export interface OrganizationDetails extends OrganizationRow {
  readonly billingEmail: string;
  readonly countryCode: string | null;
  readonly mfaRequired: boolean;
  readonly members: readonly Person[];
  readonly stores: readonly StoreRow[];
  readonly credits: readonly { readonly currency: string; readonly balance: number }[];
}

export interface StoreDetails extends StoreRow {
  readonly organizationId: Uuid;
  readonly organizationStatus: string;
  readonly ownerEmail: string;
  readonly statusChangedAt: Date;
  readonly suspendedBy: 'billing' | 'platform' | null;
  readonly countryCode: string;
  readonly currencyCode: string;
  readonly timezone: string;
  readonly defaultLocale: string;
  readonly launchedAt: Date | null;
  readonly closedAt: Date | null;
  readonly deletesAt: Date | null;
  readonly subscription: {
    readonly status: (typeof SUBSCRIPTION_STATUSES)[number];
    readonly planCode: string;
    readonly planVersion: number;
    readonly interval: string | null;
    readonly trialEndsAt: Date | null;
    readonly currentPeriodEnd: Date | null;
  } | null;
  readonly invoices: readonly {
    readonly number: number;
    readonly status: string;
    readonly total: number;
    readonly currency: string;
    readonly issuedAt: Date;
    readonly paidAt: Date | null;
  }[];
  readonly domains: readonly {
    readonly hostname: string;
    readonly kind: string;
    readonly isPrimary: boolean;
    readonly verification: string;
    readonly certificate: string;
  }[];
  readonly overrides: readonly {
    readonly key: EntitlementKey;
    readonly value: boolean | number | string | null;
    readonly reason: string;
    readonly expiresAt: Date | null;
  }[];
  readonly staff: readonly Person[];
}

export interface UserDetails extends UserRow {
  readonly emailVerified: boolean;
  readonly hasMfa: boolean;
  readonly platformRole: PlatformRole | null;
  readonly sessions: number;
  readonly organizations: readonly {
    readonly id: Uuid;
    readonly name: string;
    readonly role: string;
  }[];
  readonly stores: readonly { readonly id: Uuid; readonly name: string; readonly role: string }[];
}

const owners = alias(users, 'owners');

const organizationColumns = {
  id: organizations.id,
  name: organizations.name,
  status: organizations.status,
  ownerEmail: owners.email,
  createdAt: organizations.createdAt,
};

const storeColumns = {
  id: stores.id,
  handle: stores.handle,
  name: stores.name,
  status: stores.status,
  organizationName: organizations.name,
  planCode: plans.code,
  createdAt: stores.createdAt,
};

const userColumns = {
  id: users.id,
  email: users.email,
  name: users.name,
  status: users.status,
  createdAt: users.createdAt,
  lastSignInAt: users.lastSignInAt,
};

/** Case-insensitive containment, with no pattern characters to escape. */
const contains = (column: AnyColumn, text: string): SQL =>
  sql`strpos(lower(${column}), lower(${text})) > 0`;

function idFrom(prefix: 'org' | 'store' | 'usr', text: string): Uuid | undefined {
  const decoded = decodeTypeId(prefix, text);
  return decoded.ok ? decoded.value : undefined;
}

/** Verified boundary: the identifiers of these tables are the UUIDs the platform generated. */
const identified = <T extends { readonly id: string }>(row: T): T & { readonly id: Uuid } => ({
  ...row,
  id: row.id as Uuid,
});

const person = <T extends { readonly userId: string }>(row: T): T & { readonly userId: Uuid } => ({
  ...row,
  userId: row.userId as Uuid,
});

export class ConsoleDirectory {
  readonly #db: RuntimeDatabase;
  readonly #clock: Clock;

  constructor(db: RuntimeDatabase, clock: Clock) {
    this.#db = db;
    this.#clock = clock;
  }

  /** By TypeID, by name, or by the exact address of a member; the newest without a text. */
  async organizations(text: string): Promise<readonly OrganizationRow[]> {
    const id = idFrom('org', text);
    const member = this.#db
      .select({ one: sql`1` })
      .from(organizationMembers)
      .innerJoin(users, eq(users.id, organizationMembers.userId))
      .where(and(eq(organizationMembers.organizationId, organizations.id), eq(users.email, text)));
    const rows = await this.#organizationRows(
      text === ''
        ? undefined
        : or(
            id === undefined ? undefined : eq(organizations.id, id),
            contains(organizations.name, text),
            exists(member),
          ),
    );
    return rows.map(identified);
  }

  async organization(id: Uuid): Promise<OrganizationDetails | null> {
    const [row] = await this.#organizationRows(eq(organizations.id, id));
    const [more] = await this.#db
      .select({
        billingEmail: organizations.billingEmail,
        countryCode: organizations.countryCode,
        mfaRequired: organizations.mfaRequired,
      })
      .from(organizations)
      .where(eq(organizations.id, id));
    if (row === undefined || more === undefined) return null;
    const [members, own, credits] = await Promise.all([
      this.#db
        .select({
          userId: users.id,
          email: users.email,
          name: users.name,
          role: organizationMembers.role,
        })
        .from(organizationMembers)
        .innerJoin(users, eq(users.id, organizationMembers.userId))
        .where(eq(organizationMembers.organizationId, id))
        .orderBy(asc(users.email))
        .limit(DETAIL_LIMIT),
      this.#storeRows(eq(stores.organizationId, id), DETAIL_LIMIT),
      this.#db
        .select({
          currency: billingCredits.currencyCode,
          balance: sum(billingCredits.amount).mapWith(Number),
        })
        .from(billingCredits)
        .where(eq(billingCredits.organizationId, id))
        .groupBy(billingCredits.currencyCode)
        .orderBy(asc(billingCredits.currencyCode)),
    ]);
    return { ...identified(row), ...more, members: members.map(person), stores: own, credits };
  }

  /** By TypeID, handle, name or hostname, or the TypeID or name of their organization. */
  stores(text: string, status: StoreStatus | undefined): Promise<readonly StoreRow[]> {
    const id = idFrom('store', text);
    const organizationId = idFrom('org', text);
    const hostname = this.#db
      .select({ one: sql`1` })
      .from(domains)
      .where(and(eq(domains.storeId, stores.id), eq(domains.hostname, text)));
    return this.#storeRows(
      and(
        status === undefined ? undefined : eq(stores.status, status),
        text === ''
          ? undefined
          : or(
              id === undefined ? undefined : eq(stores.id, id),
              organizationId === undefined ? undefined : eq(stores.organizationId, organizationId),
              contains(stores.handle, text),
              contains(stores.name, text),
              contains(organizations.name, text),
              exists(hostname),
            ),
      ),
      SEARCH_LIMIT,
    );
  }

  async store(id: Uuid): Promise<StoreDetails | null> {
    const [row] = await this.#storeRows(eq(stores.id, id), 1);
    const [more] = await this.#db
      .select({
        store: {
          organizationId: stores.organizationId,
          organizationStatus: organizations.status,
          ownerEmail: owners.email,
          statusChangedAt: stores.statusChangedAt,
          suspendedBy: stores.suspendedBy,
          countryCode: stores.countryCode,
          currencyCode: stores.currencyCode,
          timezone: stores.timezone,
          defaultLocale: stores.defaultLocale,
          launchedAt: stores.launchedAt,
          closedAt: stores.closedAt,
        },
        subscription: subscriptions,
        plan: { code: plans.code, version: plans.version },
      })
      .from(stores)
      .innerJoin(organizations, eq(organizations.id, stores.organizationId))
      .innerJoin(owners, eq(owners.id, organizations.ownerUserId))
      .leftJoin(subscriptions, eq(subscriptions.storeId, stores.id))
      .leftJoin(plans, eq(plans.id, subscriptions.planId))
      .where(eq(stores.id, id));
    if (row === undefined || more === undefined) return null;
    const { plan, store, subscription } = more;
    const [invoices, hostnames, overrides, staff] = await Promise.all([
      this.#db
        .select({
          number: billingInvoices.number,
          status: billingInvoices.status,
          total: billingInvoices.totalAmount,
          currency: billingInvoices.currencyCode,
          issuedAt: billingInvoices.issuedAt,
          paidAt: billingInvoices.paidAt,
        })
        .from(billingInvoices)
        .where(eq(billingInvoices.storeId, id))
        .orderBy(desc(billingInvoices.number))
        .limit(INVOICE_LIMIT),
      this.#db
        .select({
          hostname: domains.hostname,
          kind: domains.kind,
          isPrimary: domains.isPrimary,
          verification: domains.verificationStatus,
          certificate: domains.tlsStatus,
        })
        .from(domains)
        .where(eq(domains.storeId, id))
        .orderBy(asc(domains.hostname))
        .limit(DETAIL_LIMIT),
      this.#db
        .select({
          key: entitlementOverrides.key,
          value: entitlementOverrides.value,
          reason: entitlementOverrides.reason,
          expiresAt: entitlementOverrides.expiresAt,
        })
        .from(entitlementOverrides)
        .where(eq(entitlementOverrides.storeId, id))
        .orderBy(asc(entitlementOverrides.key)),
      this.#db
        .select({ userId: users.id, email: users.email, name: users.name, role: roles.name })
        .from(storeMembers)
        .innerJoin(users, eq(users.id, storeMembers.userId))
        .innerJoin(roles, eq(roles.id, storeMembers.roleId))
        .where(eq(storeMembers.storeId, id))
        .orderBy(asc(users.email))
        .limit(DETAIL_LIMIT),
    ]);
    return {
      ...row,
      ...store,
      organizationId: store.organizationId as Uuid,
      deletesAt: store.closedAt === null ? null : deletionAt(store.closedAt),
      subscription:
        subscription === null || plan === null
          ? null
          : {
              status: subscription.status,
              planCode: plan.code,
              planVersion: plan.version,
              interval: subscription.billingInterval,
              trialEndsAt: subscription.trialEndsAt,
              currentPeriodEnd: subscription.currentPeriodEnd,
            },
      invoices,
      domains: hostnames,
      // An override the vocabulary no longer has is ignored where it is applied, and here.
      overrides: overrides.flatMap(({ key, value, ...override }) => {
        const known = ENTITLEMENT_KEYS.find((each) => each === key);
        const parsed = known === undefined ? undefined : Entitlements.shape[known].safeParse(value);
        return known === undefined || parsed?.success !== true
          ? []
          : [{ ...override, key: known, value: parsed.data }];
      }),
      staff: staff.map(person),
    };
  }

  /** By TypeID, or part of the name or address. */
  async users(text: string): Promise<readonly UserRow[]> {
    const id = idFrom('usr', text);
    const rows = await this.#db
      .select(userColumns)
      .from(users)
      .where(
        text === ''
          ? undefined
          : or(
              id === undefined ? undefined : eq(users.id, id),
              contains(users.email, text),
              contains(users.name, text),
            ),
      )
      .orderBy(desc(users.createdAt), desc(users.id))
      .limit(SEARCH_LIMIT);
    return rows.map(identified);
  }

  async user(id: Uuid): Promise<UserDetails | null> {
    const [row] = await this.#db
      .select({
        ...userColumns,
        emailVerifiedAt: users.emailVerifiedAt,
        mfaConfirmedAt: userMfa.confirmedAt,
        platformRole: platformStaff.role,
      })
      .from(users)
      .leftJoin(userMfa, eq(userMfa.userId, users.id))
      .leftJoin(platformStaff, and(eq(platformStaff.userId, users.id), platformStaff.isActive))
      .where(eq(users.id, id));
    if (row === undefined) return null;
    const [open, organizationsOf, storesOf] = await Promise.all([
      this.#db
        .select({ count: count() })
        .from(sessions)
        .where(
          and(
            eq(sessions.userId, id),
            isNull(sessions.revokedAt),
            isNull(sessions.pendingUntil),
            isNull(sessions.impersonationId),
            gt(sessions.expiresAt, this.#clock.now()),
          ),
        ),
      this.#db
        .select({
          id: organizations.id,
          name: organizations.name,
          role: organizationMembers.role,
        })
        .from(organizationMembers)
        .innerJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
        .where(eq(organizationMembers.userId, id))
        .orderBy(asc(organizations.name))
        .limit(DETAIL_LIMIT),
      this.#db
        .select({ id: stores.id, name: stores.name, role: roles.name })
        .from(storeMembers)
        .innerJoin(stores, eq(stores.id, storeMembers.storeId))
        .innerJoin(roles, eq(roles.id, storeMembers.roleId))
        .where(eq(storeMembers.userId, id))
        .orderBy(asc(stores.name))
        .limit(DETAIL_LIMIT),
    ]);
    const { emailVerifiedAt, mfaConfirmedAt, ...account } = row;
    return {
      ...identified(account),
      emailVerified: emailVerifiedAt !== null,
      hasMfa: mfaConfirmedAt !== null,
      sessions: open[0]?.count ?? 0,
      organizations: organizationsOf.map(identified),
      stores: storesOf.map(identified),
    };
  }

  #organizationRows(where: SQL | undefined) {
    return this.#db
      .select({
        ...organizationColumns,
        storeCount: this.#db.$count(
          stores,
          and(eq(stores.organizationId, organizations.id), ne(stores.status, 'closed')),
        ),
      })
      .from(organizations)
      .innerJoin(owners, eq(owners.id, organizations.ownerUserId))
      .where(where)
      .orderBy(desc(organizations.createdAt), desc(organizations.id))
      .limit(SEARCH_LIMIT);
  }

  async #storeRows(where: SQL | undefined, limit: number): Promise<readonly StoreRow[]> {
    const rows = await this.#db
      .select(storeColumns)
      .from(stores)
      .innerJoin(organizations, eq(organizations.id, stores.organizationId))
      .leftJoin(subscriptions, eq(subscriptions.storeId, stores.id))
      .leftJoin(plans, eq(plans.id, subscriptions.planId))
      // A store whose data was deleted leaves a row behind, which nobody has any use for.
      .where(and(isNull(stores.deletedAt), isNotNull(stores.provisionedAt), where))
      .orderBy(desc(stores.createdAt), desc(stores.id))
      .limit(limit);
    return rows.map(identified);
  }
}
