// A store's domains in `platform.domains` (data model §3). The table is of the control plane, without
// row-level security: every query here names the store of the open unit of work itself.
import { invariant, type Uuid } from '@sb/core';
import { domains, type RuntimeDatabase } from '@sb/db';
import { and, asc, desc, eq, inArray, lte, ne, sql } from 'drizzle-orm';

import { violatesUnique } from '../../../runtime/database/unique-violation.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { DomainStore, StoreDomain } from '../application/custom-domains.ts';
import type { DueDomain, DueDomains } from '../application/domain-checks.ts';

type Row = typeof domains.$inferSelect;

/** Until a claimed domain is due again, should the worker stop half-way. */
const CLAIM_MS = 5 * 60_000;

function domainOf(row: Row): StoreDomain {
  return {
    // Verified boundary: the columns hold UUIDs.
    id: row.id as Uuid,
    storeId: row.storeId as Uuid,
    hostname: row.hostname,
    kind: row.kind,
    isPrimary: row.isPrimary,
    verification: row.verificationStatus,
    certificate: row.tlsStatus,
    problem: row.problem,
    token: row.verificationToken,
    failingSince: row.failingSince,
    verifiedAt: row.verifiedAt,
    nextCheckAt: row.nextCheckAt,
    lastCheckedAt: row.lastCheckedAt,
    createdAt: row.createdAt,
  };
}

const stateOf = (domain: StoreDomain) => ({
  isPrimary: domain.isPrimary,
  verificationStatus: domain.verification,
  tlsStatus: domain.certificate,
  problem: domain.problem,
  failingSince: domain.failingSince,
  verifiedAt: domain.verifiedAt,
  nextCheckAt: domain.nextCheckAt,
  lastCheckedAt: domain.lastCheckedAt,
});

export class PostgresCustomDomains implements DomainStore {
  readonly #units: UnitOfWork;

  constructor(units: UnitOfWork) {
    this.#units = units;
  }

  async list(): Promise<readonly StoreDomain[]> {
    const { transaction, storeId } = this.#unit();
    const rows = await transaction
      .select()
      .from(domains)
      .where(eq(domains.storeId, storeId))
      .orderBy(desc(domains.kind), asc(domains.createdAt), asc(domains.id));
    return rows.map(domainOf);
  }

  async lock(id: Uuid): Promise<StoreDomain | null> {
    const { transaction, storeId } = this.#unit();
    // Every domain of the store, always in one order: which one is primary is a matter of all.
    const rows = await transaction
      .select()
      .from(domains)
      .where(eq(domains.storeId, storeId))
      .orderBy(asc(domains.id))
      .for('update');
    const row = rows.find((candidate) => candidate.id === id);
    return row === undefined ? null : domainOf(row);
  }

  async insert(domain: StoreDomain): Promise<boolean> {
    const { transaction, storeId } = this.#unit();
    invariant(domain.storeId === storeId, 'A domain is added to the store of the unit');
    try {
      await transaction.transaction((savepoint) =>
        savepoint.insert(domains).values({
          ...stateOf(domain),
          id: domain.id,
          storeId,
          hostname: domain.hostname,
          kind: domain.kind,
          verificationToken: domain.token,
          createdAt: domain.createdAt,
          updatedAt: domain.createdAt,
        }),
      );
      return true;
    } catch (error) {
      if (violatesUnique(error, 'domains_store_id_hostname_key')) return false;
      throw error;
    }
  }

  async save(domain: StoreDomain, now: Date): Promise<void> {
    const { transaction, storeId } = this.#unit();
    await transaction
      .update(domains)
      .set({ ...stateOf(domain), updatedAt: now })
      .where(and(eq(domains.storeId, storeId), eq(domains.id, domain.id)));
  }

  async delete(id: Uuid): Promise<void> {
    const { transaction, storeId } = this.#unit();
    await transaction
      .delete(domains)
      .where(and(eq(domains.storeId, storeId), eq(domains.id, id), eq(domains.kind, 'custom')));
  }

  async verifiedElsewhere(hostname: string): Promise<boolean> {
    const { transaction, storeId } = this.#unit();
    const rows = await transaction
      .select({ id: domains.id })
      .from(domains)
      .where(
        and(
          eq(domains.hostname, hostname),
          eq(domains.verificationStatus, 'verified'),
          ne(domains.storeId, storeId),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  #unit() {
    const transaction = this.#units.controlTransaction();
    invariant(transaction !== undefined, 'Domains are read and written in a unit of work');
    return { transaction, storeId: this.#units.context.storeId };
  }
}

/** The domains of every store whose look is due, for the worker. */
export class PostgresDueDomains implements DueDomains {
  readonly #db: RuntimeDatabase;

  constructor(db: RuntimeDatabase) {
    this.#db = db;
  }

  async claim(now: Date, limit: number): Promise<readonly DueDomain[]> {
    const due = this.#db
      .select({ id: domains.id })
      .from(domains)
      .where(and(eq(domains.kind, 'custom'), lte(domains.nextCheckAt, now)))
      .orderBy(asc(domains.nextCheckAt))
      .limit(limit)
      .for('update', { skipLocked: true });
    const rows = await this.#db
      .update(domains)
      .set({ nextCheckAt: new Date(now.getTime() + CLAIM_MS) })
      .where(inArray(domains.id, due))
      .returning({
        id: domains.id,
        storeId: domains.storeId,
        hostname: domains.hostname,
        token: sql<string>`coalesce(${domains.verificationToken}, '')`,
      });
    // Verified boundary: the columns hold UUIDs.
    return rows.map((row) => ({ ...row, id: row.id as Uuid, storeId: row.storeId as Uuid }));
  }
}
