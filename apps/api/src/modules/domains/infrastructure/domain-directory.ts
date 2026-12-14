// Which store a hostname belongs to, for the Storefront API (API design §4; DOM-001). Only verified
// hostnames name a store: one a merchant has not proven to own serves nobody's storefront.
import type { Uuid } from '@sb/core';
import { domains, type RuntimeDatabase } from '@sb/db';
import { and, eq } from 'drizzle-orm';

export class DomainDirectory {
  readonly #db: RuntimeDatabase;

  constructor(db: RuntimeDatabase) {
    this.#db = db;
  }

  /** The store served at `hostname` (case aside), or `null`. */
  async storeAt(hostname: string): Promise<Uuid | null> {
    const [row] = await this.#db
      .select({ storeId: domains.storeId })
      .from(domains)
      .where(and(eq(domains.hostname, hostname), eq(domains.verificationStatus, 'verified')));
    // Verified boundary: store_id holds UUIDs.
    return row === undefined ? null : (row.storeId as Uuid);
  }

  /** The hostname the store is served at; the others redirect to it. */
  async primaryHostname(storeId: Uuid): Promise<string | null> {
    const [row] = await this.#db
      .select({ hostname: domains.hostname })
      .from(domains)
      .where(and(eq(domains.storeId, storeId), eq(domains.isPrimary, true)));
    return row?.hostname ?? null;
  }
}
