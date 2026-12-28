// `tenant.api_tokens` and `tenant.api_token_usage` (data model §9), in the open unit of work of a
// store.
import { isApiTokenPermission } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { apiTokens, apiTokenUsage } from '@sb/db';
import { and, asc, eq, gt, gte, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { ApiTokenRecord, ApiTokenRepository, UsageRow } from '../application/ports.ts';

function recordOf(row: typeof apiTokens.$inferSelect): ApiTokenRecord {
  return {
    // Verified boundary: identifiers are the UUIDs the database holds.
    id: row.id as Uuid,
    name: row.name,
    // One that tokens can no longer have is not given.
    permissions: row.permissions.filter(isApiTokenPermission),
    tokenHash: row.tokenHash,
    hint: row.hint,
    previousTokenHash: row.previousTokenHash,
    previousExpiresAt: row.previousExpiresAt,
    createdBy: row.createdBy as Uuid,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastUsedAt: row.lastUsedAt,
    expiresAt: row.expiresAt,
  };
}

export class PostgresApiTokens extends TenantRepository implements ApiTokenRepository {
  async lock(): Promise<void> {
    await this.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`api-tokens:${this.storeId}`}, 0))`,
    );
  }

  async list(): Promise<readonly ApiTokenRecord[]> {
    const rows = await this.tx
      .select()
      .from(apiTokens)
      .where(this.#inUse())
      .orderBy(asc(apiTokens.createdAt), asc(apiTokens.id));
    return rows.map(recordOf);
  }

  async find(id: Uuid): Promise<ApiTokenRecord | null> {
    const [row] = await this.tx
      .select()
      .from(apiTokens)
      .where(and(this.#inUse(), eq(apiTokens.id, id)));
    return row === undefined ? null : recordOf(row);
  }

  async working(tokenHash: string, now: Date): Promise<ApiTokenRecord | null> {
    const [row] = await this.tx
      .select()
      .from(apiTokens)
      .where(
        and(
          this.#inUse(),
          or(
            eq(apiTokens.tokenHash, tokenHash),
            and(eq(apiTokens.previousTokenHash, tokenHash), gt(apiTokens.previousExpiresAt, now)),
          ),
          or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, now)),
        ),
      );
    return row === undefined ? null : recordOf(row);
  }

  async insert(token: ApiTokenRecord): Promise<void> {
    await this.tx
      .insert(apiTokens)
      .values({ ...token, permissions: [...token.permissions], storeId: this.storeId });
  }

  async update(token: ApiTokenRecord): Promise<void> {
    await this.tx
      .update(apiTokens)
      .set({
        name: token.name,
        permissions: [...token.permissions],
        tokenHash: token.tokenHash,
        hint: token.hint,
        previousTokenHash: token.previousTokenHash,
        previousExpiresAt: token.previousExpiresAt,
        updatedAt: token.updatedAt,
      })
      .where(and(this.#inUse(), eq(apiTokens.id, token.id)));
  }

  async revoke(id: Uuid, now: Date): Promise<boolean> {
    const rows = await this.tx
      .update(apiTokens)
      .set({ revokedAt: now, updatedAt: now, previousTokenHash: null, previousExpiresAt: null })
      .where(and(this.#inUse(), eq(apiTokens.id, id)))
      .returning({ id: apiTokens.id });
    return rows.length > 0;
  }

  async names(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, string>> {
    const rows = await this.tx
      .select({ id: apiTokens.id, name: apiTokens.name })
      .from(apiTokens)
      .where(and(this.ofStore(apiTokens.storeId), inArray(apiTokens.id, [...ids])));
    return new Map(rows.map(({ id, name }) => [id as Uuid, name]));
  }

  async usage(id: Uuid, from: string): Promise<readonly UsageRow[]> {
    const rows = await this.tx
      .select()
      .from(apiTokenUsage)
      .where(
        and(
          this.ofStore(apiTokenUsage.storeId),
          eq(apiTokenUsage.apiTokenId, id),
          gte(apiTokenUsage.day, from),
        ),
      );
    return rows.map((row) => ({ ...row, apiTokenId: row.apiTokenId as Uuid }));
  }

  async addUsage(rows: readonly UsageRow[], lastUsed: ReadonlyMap<Uuid, Date>): Promise<void> {
    // Always in the same order: two processes that write at once wait for each other in turn.
    const key = ({ apiTokenId, day, operationId }: UsageRow) =>
      `${apiTokenId}|${day}|${operationId}`;
    const ordered = rows.toSorted((a, b) => (key(a) < key(b) ? -1 : 1));
    if (ordered.length > 0) {
      const added = (column: string): SQL =>
        sql.raw(`"api_token_usage"."${column}" + excluded."${column}"`);
      await this.tx
        .insert(apiTokenUsage)
        .values(ordered.map((row) => ({ ...row, storeId: this.storeId })))
        .onConflictDoUpdate({
          target: [
            apiTokenUsage.storeId,
            apiTokenUsage.apiTokenId,
            apiTokenUsage.day,
            apiTokenUsage.operationId,
          ],
          set: {
            requests: added('requests'),
            refused: added('refused'),
            rateLimited: added('rate_limited'),
            failed: added('failed'),
          },
        });
    }
    for (const [id, at] of [...lastUsed].toSorted(([a], [b]) => (a < b ? -1 : 1))) {
      await this.tx
        .update(apiTokens)
        .set({
          lastUsedAt: sql`greatest(${apiTokens.lastUsedAt}, ${at.toISOString()}::timestamptz)`,
        })
        .where(and(this.ofStore(apiTokens.storeId), eq(apiTokens.id, id)));
    }
  }

  /** Those of the store that nobody revoked. */
  #inUse(): SQL | undefined {
    return and(this.ofStore(apiTokens.storeId), isNull(apiTokens.revokedAt));
  }
}
