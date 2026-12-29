// Every store of the platform, for the worker's nightly jobs that visit each store's own data
// (data-plane modules such as media cleanup), a store's currency for its imports and exports, and
// what the public may know of a store, for the Storefront API. It reads only the store registry
// (`platform.stores`) and who is invited to a store, in identifier order, a page at a time; what a job then does in a store runs
// in that store's unit of work, under row-level security.
import type { Uuid } from '@sb/core';
import { invitations, type RuntimeDatabase, stores } from '@sb/db';
import { and, asc, eq, gt, inArray, isNotNull, isNull, type SQL } from 'drizzle-orm';

/** A store as shoppers may know it; its hostname is the domains module's. */
export interface PublicStore {
  readonly id: Uuid;
  readonly handle: string;
  readonly name: string;
  readonly status: (typeof stores.$inferSelect)['status'];
  readonly countryCode: string;
  readonly currencyCode: string;
  readonly defaultLocale: string;
  readonly timezone: string;
}

export class StoreDirectory {
  readonly #db: RuntimeDatabase;

  constructor(db: RuntimeDatabase) {
    this.#db = db;
  }

  /** Up to `limit` store identifiers after `after` (from the first with `null`), ascending. */
  storeIdsAfter(after: Uuid | null, limit: number): Promise<readonly Uuid[]> {
    return this.#idsAfter(after, limit, isNull(stores.deletedAt));
  }

  /**
   * Those that shoppers can use. For work that writes to people or publishes: a store that was
   * suspended or closed does neither (TEN-006).
   */
  readonly inService: Pick<StoreDirectory, 'storeIdsAfter'> = {
    storeIdsAfter: (after, limit) =>
      this.#idsAfter(after, limit, inArray(stores.status, ['trial', 'active', 'past_due'])),
  };

  async #idsAfter(
    after: Uuid | null,
    limit: number,
    among: SQL | undefined,
  ): Promise<readonly Uuid[]> {
    const rows = await this.#db
      .select({ id: stores.id })
      .from(stores)
      .where(and(among, after === null ? undefined : gt(stores.id, after)))
      .orderBy(asc(stores.id))
      .limit(limit);
    // Verified boundary: store identifiers are UUIDs.
    return rows.map((row) => row.id as Uuid);
  }

  /** The store's currency, from the registry; `null` for a store that does not exist. */
  async currencyOf(storeId: Uuid): Promise<string | null> {
    const [row] = await this.#db
      .select({ currencyCode: stores.currencyCode })
      .from(stores)
      .where(eq(stores.id, storeId));
    return row?.currencyCode ?? null;
  }

  /** Whether it is a partner's store to build in, which takes no live payment (ADR-027). */
  async isDevelopment(storeId: Uuid): Promise<boolean> {
    const [row] = await this.#db
      .select({ isDevelopment: stores.isDevelopment })
      .from(stores)
      .where(eq(stores.id, storeId));
    return row?.isDevelopment ?? false;
  }

  /** The organization of the store; `null` for a store that does not exist. */
  async organizationOf(storeId: Uuid): Promise<Uuid | null> {
    const [row] = await this.#db
      .select({ organizationId: stores.organizationId })
      .from(stores)
      .where(and(eq(stores.id, storeId), isNull(stores.deletedAt)));
    return row === undefined ? null : (row.organizationId as Uuid);
  }

  /** Whether a store waits for this person to join its staff. */
  async invitesStaff(email: string, now: Date): Promise<boolean> {
    const [invitation] = await this.#db
      .select({ id: invitations.id })
      .from(invitations)
      .where(
        and(
          eq(invitations.email, email),
          isNull(invitations.acceptedAt),
          isNull(invitations.revokedAt),
          gt(invitations.expiresAt, now),
        ),
      )
      .limit(1);
    return invitation !== undefined;
  }

  /** The store's public profile; `null` for one that does not exist or is still being set up. */
  async publicStore(storeId: Uuid): Promise<PublicStore | null> {
    const [row] = await this.#db
      .select({
        handle: stores.handle,
        name: stores.name,
        status: stores.status,
        countryCode: stores.countryCode,
        currencyCode: stores.currencyCode,
        defaultLocale: stores.defaultLocale,
        timezone: stores.timezone,
      })
      .from(stores)
      .where(and(eq(stores.id, storeId), isNotNull(stores.provisionedAt)));
    return row === undefined ? null : { id: storeId, ...row };
  }
}
