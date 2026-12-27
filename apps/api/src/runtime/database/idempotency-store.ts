// The idempotency keys in `platform.idempotency_keys` (data model §3). A claim is its own statement,
// committed at once, so that a concurrent retry sees it; the stored response is written in the
// request's unit of work when there is one, so that it commits with the change it answers.
import { Inject, Injectable } from '@nestjs/common';
import type { Uuid } from '@sb/core';
import { idempotencyKeys, type RuntimeDatabase } from '@sb/db';
import { and, eq, lte, or, sql } from 'drizzle-orm';

import {
  IDEMPOTENCY_LEASE_MS,
  IDEMPOTENCY_TTL_MS,
  type IdempotencyClaim,
  type IdempotencyRecord,
  type IdempotencyStore,
  type StoredResponse,
} from '../http/idempotency.ts';
import { DATABASE } from '../tokens.ts';
import { UnitOfWork } from './unit-of-work.ts';

/** A claim races at most with a release between its two statements; it then tries again. */
const CLAIM_ATTEMPTS = 3;

@Injectable()
export class PostgresIdempotencyStore implements IdempotencyStore {
  readonly #db: RuntimeDatabase;
  readonly #units: Pick<UnitOfWork, 'controlTransaction'>;

  constructor(
    @Inject(DATABASE) db: RuntimeDatabase,
    @Inject(UnitOfWork) units: Pick<UnitOfWork, 'controlTransaction'>,
  ) {
    this.#db = db;
    this.#units = units;
  }

  async claim({
    scope,
    key,
    requestHash,
    now,
  }: IdempotencyClaim): Promise<{ readonly record: IdempotencyRecord | null }> {
    const expiresAt = new Date(now.getTime() + IDEMPOTENCY_TTL_MS);
    const abandonedBefore = new Date(now.getTime() - IDEMPOTENCY_LEASE_MS);
    const fresh = {
      requestHash,
      status: 'in_progress' as const,
      responseStatus: null,
      responseBody: null,
      createdAt: now,
      expiresAt,
    };
    for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt += 1) {
      // Inserted, or taken over from an expired record or an abandoned claim.
      const claimed = await this.#db
        .insert(idempotencyKeys)
        .values({ scope, key, ...fresh })
        .onConflictDoUpdate({
          target: [idempotencyKeys.scope, idempotencyKeys.key],
          set: fresh,
          setWhere:
            or(
              lte(idempotencyKeys.expiresAt, now),
              and(
                eq(idempotencyKeys.status, 'in_progress'),
                lte(idempotencyKeys.createdAt, abandonedBefore),
              ),
            ) ?? sql`false`,
        })
        .returning({ id: idempotencyKeys.id });
      if (claimed.length > 0) return { record: null };
      const [record] = await this.#db
        .select({
          requestHash: idempotencyKeys.requestHash,
          status: idempotencyKeys.status,
          responseStatus: idempotencyKeys.responseStatus,
          responseBody: idempotencyKeys.responseBody,
        })
        .from(idempotencyKeys)
        .where(and(eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.key, key)));
      if (record !== undefined) return { record };
    }
    throw new Error('An idempotency key could be neither claimed nor read');
  }

  async complete(scope: string, key: string, response: StoredResponse, now: Date): Promise<void> {
    const db = this.#units.controlTransaction() ?? this.#db;
    await db
      .update(idempotencyKeys)
      .set({
        status: 'completed',
        responseStatus: response.status,
        responseBody: response.body,
        expiresAt: new Date(now.getTime() + IDEMPOTENCY_TTL_MS),
      })
      .where(
        and(
          eq(idempotencyKeys.scope, scope),
          eq(idempotencyKeys.key, key),
          eq(idempotencyKeys.status, 'in_progress'),
        ),
      );
  }

  async release(scope: string, key: string): Promise<void> {
    await this.#db
      .delete(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.scope, scope),
          eq(idempotencyKeys.key, key),
          eq(idempotencyKeys.status, 'in_progress'),
        ),
      );
  }

  /**
   * Empties the stored responses of a store that may hold something of a person who is erased
   * (P7.6.1): all of its staff's, which answer with customers, addresses and orders, and those of
   * shoppers with the person's email or of their account. The records stay, so that a retry is
   * still not carried out twice; it is answered with the status alone.
   */
  async emptyResponsesAbout(storeId: Uuid, email: string): Promise<void> {
    const db = this.#units.controlTransaction() ?? this.#db;
    await db
      .update(idempotencyKeys)
      .set({ responseBody: null })
      .where(
        and(
          sql`split_part(${idempotencyKeys.scope}, ':', 3) = ${storeId}`,
          sql`${idempotencyKeys.responseBody} is not null`,
          or(
            sql`split_part(${idempotencyKeys.scope}, ':', 1) = 'admin'`,
            sql`split_part(${idempotencyKeys.scope}, ':', 4) = 'customer'`,
            sql`strpos(lower(${idempotencyKeys.responseBody}::text), lower(${email})) > 0`,
          ),
        ),
      );
  }

  /** Deletes the records whose 24 hours are over; the nightly retention job calls it. */
  async deleteExpired(now: Date): Promise<number> {
    const deleted = await this.#db
      .delete(idempotencyKeys)
      .where(lte(idempotencyKeys.expiresAt, now))
      .returning({ id: idempotencyKeys.id });
    return deleted.length;
  }
}
