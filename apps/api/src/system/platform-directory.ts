// What platform operators look up (P1.9.1; the console of PLT-001 follows in P7): organizations
// and stores across every customer, and one store in detail. These are control-plane reads that
// the runtime role may make. Each lookup is audited in `platform.audit_logs` with its operator,
// because seeing a customer's data is an action too (security §13).
import { type Clock, decodeTypeId, type Uuid } from '@sb/core';
import {
  domains,
  organizationMembers,
  organizations,
  plans,
  type RuntimeDatabase,
  storeMembers,
  stores,
  subscriptions,
  users,
} from '@sb/db';
import { type AnyColumn, and, asc, count, eq, exists, or, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { type AuditSummary, recordPlatformAudit } from '../runtime/audit/audit-log.ts';
import {
  asControlTransaction,
  type ControlTransaction,
} from '../runtime/database/control-transaction.ts';

/** At most this many matches are listed; a narrower search finds the rest. */
export const SEARCH_LIMIT = 20;

export interface OrganizationMatch {
  readonly id: Uuid;
  readonly name: string;
  readonly status: string;
  readonly ownerEmail: string;
  readonly storeCount: number;
}

export interface StoreMatch {
  readonly id: Uuid;
  readonly handle: string;
  readonly name: string;
  readonly status: string;
  readonly organizationName: string;
}

export interface StoreDetails {
  readonly id: Uuid;
  readonly handle: string;
  readonly name: string;
  readonly status: string;
  readonly statusChangedAt: Date;
  readonly countryCode: string;
  readonly currencyCode: string;
  readonly timezone: string;
  readonly defaultLocale: string;
  readonly createdAt: Date;
  readonly provisionedAt: Date | null;
  readonly closedAt: Date | null;
  readonly organization: {
    readonly id: Uuid;
    readonly name: string;
    readonly status: string;
    readonly ownerEmail: string;
  };
  readonly subscription: {
    readonly status: string;
    readonly planCode: string;
    readonly planVersion: number;
    readonly trialEndsAt: Date | null;
  } | null;
  readonly domains: readonly {
    readonly hostname: string;
    readonly kind: string;
    readonly isPrimary: boolean;
    readonly verificationStatus: string;
    readonly tlsStatus: string;
  }[];
  /** Staff of this store; the organization's members reach it as well. */
  readonly storeMemberCount: number;
  readonly organizationMemberCount: number;
}

/** Case-insensitive containment, with no pattern characters to escape. */
function contains(column: AnyColumn, text: string): SQL {
  return sql`strpos(lower(${column}), lower(${text})) > 0`;
}

function uuidOf(prefix: 'org' | 'store', text: string): Uuid | undefined {
  const decoded = decodeTypeId(prefix, text);
  return decoded.ok ? decoded.value : undefined;
}

/** The organizations' owners, joined beside the members' accounts. */
const owners = alias(users, 'owners');

export class PlatformDirectory {
  readonly #db: RuntimeDatabase;
  readonly #clock: Clock;

  constructor(db: RuntimeDatabase, clock: Clock) {
    this.#db = db;
    this.#clock = clock;
  }

  /** By TypeID, by name, or by the exact address of one of their members. */
  findOrganizations(text: string, operator: string): Promise<readonly OrganizationMatch[]> {
    const id = uuidOf('org', text);
    return this.#audited(
      { action: 'organization.searched', resourceType: 'organization', operator, query: text },
      async (tx) => {
        const rows = await tx
          .select({
            id: organizations.id,
            name: organizations.name,
            status: organizations.status,
            ownerEmail: owners.email,
            storeCount: tx.$count(stores, eq(stores.organizationId, organizations.id)),
          })
          .from(organizations)
          .innerJoin(owners, eq(owners.id, organizations.ownerUserId))
          .where(
            or(
              id === undefined ? undefined : eq(organizations.id, id),
              contains(organizations.name, text),
              exists(
                tx
                  .select({ one: sql`1` })
                  .from(organizationMembers)
                  .innerJoin(users, eq(users.id, organizationMembers.userId))
                  .where(
                    and(
                      eq(organizationMembers.organizationId, organizations.id),
                      eq(users.email, text),
                    ),
                  ),
              ),
            ),
          )
          .orderBy(asc(organizations.name), asc(organizations.id))
          .limit(SEARCH_LIMIT);
        return rows.map((row) => ({ ...row, id: row.id as Uuid }));
      },
    );
  }

  /** By TypeID, handle, name, any of their hostnames, or their organization's TypeID. */
  findStores(text: string, operator: string): Promise<readonly StoreMatch[]> {
    const storeId = uuidOf('store', text);
    const organizationId = uuidOf('org', text);
    return this.#audited(
      { action: 'store.searched', resourceType: 'store', operator, query: text },
      async (tx) => {
        const rows = await tx
          .select({
            id: stores.id,
            handle: stores.handle,
            name: stores.name,
            status: stores.status,
            organizationName: organizations.name,
          })
          .from(stores)
          .innerJoin(organizations, eq(organizations.id, stores.organizationId))
          .where(
            or(
              storeId === undefined ? undefined : eq(stores.id, storeId),
              organizationId === undefined ? undefined : eq(stores.organizationId, organizationId),
              contains(stores.handle, text),
              contains(stores.name, text),
              exists(
                tx
                  .select({ one: sql`1` })
                  .from(domains)
                  .where(and(eq(domains.storeId, stores.id), eq(domains.hostname, text))),
              ),
            ),
          )
          .orderBy(asc(stores.handle))
          .limit(SEARCH_LIMIT);
        return rows.map((row) => ({ ...row, id: row.id as Uuid }));
      },
    );
  }

  /** The id of the store `reference` names exactly: its TypeID, handle or one of its hostnames. */
  async resolveStore(reference: string): Promise<Uuid | null> {
    const id = uuidOf('store', reference);
    const [row] = await this.#db
      .select({ id: stores.id })
      .from(stores)
      .where(
        or(
          id === undefined ? undefined : eq(stores.id, id),
          eq(stores.handle, reference),
          exists(
            this.#db
              .select({ one: sql`1` })
              .from(domains)
              .where(and(eq(domains.storeId, stores.id), eq(domains.hostname, reference))),
          ),
        ),
      )
      .limit(1);
    return row === undefined ? null : (row.id as Uuid);
  }

  /** Everything an operator needs to know about one store, or null when there is no such store. */
  async showStore(storeId: Uuid, operator: string): Promise<StoreDetails | null> {
    return this.#db.transaction(async (raw) => {
      const tx = asControlTransaction(raw);
      const [row] = await tx
        .select({
          store: stores,
          organization: {
            id: organizations.id,
            name: organizations.name,
            status: organizations.status,
            ownerEmail: owners.email,
          },
          subscription: {
            status: subscriptions.status,
            planCode: plans.code,
            planVersion: plans.version,
            trialEndsAt: subscriptions.trialEndsAt,
          },
        })
        .from(stores)
        .innerJoin(organizations, eq(organizations.id, stores.organizationId))
        .innerJoin(owners, eq(owners.id, organizations.ownerUserId))
        .leftJoin(subscriptions, eq(subscriptions.storeId, stores.id))
        .leftJoin(plans, eq(plans.id, subscriptions.planId))
        .where(eq(stores.id, storeId))
        .limit(1);
      if (row === undefined) return null;
      const hostnames = await tx
        .select({
          hostname: domains.hostname,
          kind: domains.kind,
          isPrimary: domains.isPrimary,
          verificationStatus: domains.verificationStatus,
          tlsStatus: domains.tlsStatus,
        })
        .from(domains)
        .where(eq(domains.storeId, storeId))
        .orderBy(asc(domains.hostname));
      const [storeStaff] = await tx
        .select({ value: count() })
        .from(storeMembers)
        .where(eq(storeMembers.storeId, storeId));
      const [organizationStaff] = await tx
        .select({ value: count() })
        .from(organizationMembers)
        .where(eq(organizationMembers.organizationId, row.organization.id));
      const { store, organization, subscription } = row;
      await recordPlatformAudit(tx, {
        action: 'store.viewed',
        actor: { type: 'system', id: null },
        resourceType: 'store',
        resourceId: storeId,
        summary: { operator },
        occurredAt: this.#clock.now(),
        organizationId: organization.id as Uuid,
        storeId,
      });
      return {
        id: storeId,
        handle: store.handle,
        name: store.name,
        status: store.status,
        statusChangedAt: store.statusChangedAt,
        countryCode: store.countryCode,
        currencyCode: store.currencyCode,
        timezone: store.timezone,
        defaultLocale: store.defaultLocale,
        createdAt: store.createdAt,
        provisionedAt: store.provisionedAt,
        closedAt: store.closedAt,
        organization: { ...organization, id: organization.id as Uuid },
        subscription:
          // Left-joined: all of its columns are null when the store has no subscription.
          subscription.status === null ||
          subscription.planCode === null ||
          subscription.planVersion === null
            ? null
            : {
                status: subscription.status,
                planCode: subscription.planCode,
                planVersion: subscription.planVersion,
                trialEndsAt: subscription.trialEndsAt,
              },
        domains: hostnames,
        storeMemberCount: storeStaff?.value ?? 0,
        organizationMemberCount: organizationStaff?.value ?? 0,
      };
    });
  }

  /** Runs a search and records it, with how many it found, in one transaction. */
  #audited<T>(
    entry: {
      readonly action: string;
      readonly resourceType: string;
      readonly operator: string;
      readonly query: string;
    },
    search: (tx: ControlTransaction) => Promise<readonly T[]>,
  ): Promise<readonly T[]> {
    return this.#db.transaction(async (raw) => {
      const tx = asControlTransaction(raw);
      const found = await search(tx);
      const summary: AuditSummary = {
        query: entry.query,
        results: found.length,
        operator: entry.operator,
      };
      await recordPlatformAudit(tx, {
        action: entry.action,
        actor: { type: 'system', id: null },
        resourceType: entry.resourceType,
        resourceId: null,
        summary,
        occurredAt: this.#clock.now(),
        organizationId: null,
        storeId: null,
      });
      return found;
    });
  }
}
