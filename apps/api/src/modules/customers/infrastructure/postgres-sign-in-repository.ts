// `tenant.customer_auth_codes` and `tenant.customer_sessions` (data model §5; security §5.2), in the
// open unit of work of a store: a session is looked up by its token's hash within that store, so
// the token of another store finds nothing.
import type { Uuid } from '@sb/core';
import { customerAuthCodes, customerSessions } from '@sb/db';
import { and, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { CodeRecord, SessionRecord, SignInRepository } from '../application/ports.ts';

function codeOf(row: typeof customerAuthCodes.$inferSelect): CodeRecord {
  return {
    id: row.id as Uuid,
    email: row.email,
    codeHash: row.codeHash,
    attempts: row.attempts,
    expiresAt: row.expiresAt,
    consumedAt: row.consumedAt,
  };
}

class PostgresSignInRepository extends TenantRepository implements SignInRepository {
  async insertCode(code: CodeRecord, now: Date): Promise<void> {
    await this.tx
      .insert(customerAuthCodes)
      .values({ ...code, storeId: this.storeId, createdAt: now });
  }

  async findCode(id: Uuid): Promise<CodeRecord | null> {
    const [row] = await this.tx
      .select()
      .from(customerAuthCodes)
      .where(and(this.ofStore(customerAuthCodes.storeId), eq(customerAuthCodes.id, id)));
    return row === undefined ? null : codeOf(row);
  }

  async newestCode(email: string): Promise<CodeRecord | null> {
    const [row] = await this.tx
      .select()
      .from(customerAuthCodes)
      .where(and(this.ofStore(customerAuthCodes.storeId), eq(customerAuthCodes.email, email)))
      .orderBy(desc(customerAuthCodes.createdAt), desc(customerAuthCodes.id))
      .limit(1)
      .for('update');
    return row === undefined ? null : codeOf(row);
  }

  async #changeCode(
    id: Uuid,
    change: Parameters<ReturnType<typeof this.tx.update<typeof customerAuthCodes>>['set']>[0],
  ): Promise<void> {
    await this.tx
      .update(customerAuthCodes)
      .set(change)
      .where(and(this.ofStore(customerAuthCodes.storeId), eq(customerAuthCodes.id, id)));
  }

  setCodeHash(id: Uuid, codeHash: string): Promise<void> {
    return this.#changeCode(id, { codeHash });
  }

  countAttempt(id: Uuid): Promise<void> {
    return this.#changeCode(id, { attempts: sql`${customerAuthCodes.attempts} + 1` });
  }

  consumeCode(id: Uuid, now: Date): Promise<void> {
    return this.#changeCode(id, { consumedAt: now });
  }

  async insertSession(
    session: SessionRecord & { readonly ip: string | null; readonly userAgent: string | null },
    now: Date,
  ): Promise<void> {
    await this.tx
      .insert(customerSessions)
      .values({ ...session, storeId: this.storeId, createdAt: now });
  }

  async findSession(tokenHash: string): Promise<SessionRecord | null> {
    const [row] = await this.tx
      .select()
      .from(customerSessions)
      .where(
        and(this.ofStore(customerSessions.storeId), eq(customerSessions.tokenHash, tokenHash)),
      );
    if (row === undefined) return null;
    return {
      id: row.id as Uuid,
      customerId: row.customerId as Uuid,
      tokenHash: row.tokenHash,
      expiresAt: row.expiresAt,
      revokedAt: row.revokedAt,
    };
  }

  async revokeSession(tokenHash: string, now: Date): Promise<void> {
    await this.tx
      .update(customerSessions)
      .set({ revokedAt: now })
      .where(
        and(
          this.ofStore(customerSessions.storeId),
          eq(customerSessions.tokenHash, tokenHash),
          isNull(customerSessions.revokedAt),
        ),
      );
  }

  async revokeSessionsOf(customerId: Uuid, now: Date): Promise<void> {
    await this.tx
      .update(customerSessions)
      .set({ revokedAt: now })
      .where(
        and(
          this.ofStore(customerSessions.storeId),
          eq(customerSessions.customerId, customerId),
          isNull(customerSessions.revokedAt),
        ),
      );
  }

  async deleteEnded(before: Date, limit: number): Promise<number> {
    const codes = this.tx
      .select({ id: customerAuthCodes.id })
      .from(customerAuthCodes)
      .where(and(this.ofStore(customerAuthCodes.storeId), lt(customerAuthCodes.expiresAt, before)))
      .limit(limit);
    const goneCodes = await this.tx
      .delete(customerAuthCodes)
      .where(
        and(
          this.ofStore(customerAuthCodes.storeId),
          inArray(customerAuthCodes.id, sql`(${codes})`),
        ),
      )
      .returning({ id: customerAuthCodes.id });
    const sessions = this.tx
      .select({ id: customerSessions.id })
      .from(customerSessions)
      .where(
        and(
          this.ofStore(customerSessions.storeId),
          or(lt(customerSessions.expiresAt, before), lt(customerSessions.revokedAt, before)),
        ),
      )
      .limit(limit);
    const goneSessions = await this.tx
      .delete(customerSessions)
      .where(
        and(
          this.ofStore(customerSessions.storeId),
          inArray(customerSessions.id, sql`(${sessions})`),
        ),
      )
      .returning({ id: customerSessions.id });
    // The larger of the two: a batch is full, and another follows, when either table filled it.
    return Math.max(goneCodes.length, goneSessions.length);
  }
}

export function signInRepositoryOf(units: Pick<UnitOfWork, 'scope'>): () => SignInRepository {
  return () => new PostgresSignInRepository(units.scope);
}
