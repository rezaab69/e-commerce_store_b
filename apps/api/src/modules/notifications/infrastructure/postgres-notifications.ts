// `tenant.email_messages` and `tenant.notification_preferences` (data model §7), in the open unit of
// work of a store.
import type { Uuid } from '@sb/core';
import { emailMessages, notificationPreferences } from '@sb/db';
import { and, asc, count, desc, eq, gte, inArray, lt, or, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { Claim, EmailLog, EmailRecord, NewEmail, Preferences } from '../application/ports.ts';

type Row = typeof emailMessages.$inferSelect;

/** Verified boundary: the identifiers are UUID columns. */
function emailOf(row: Row): EmailRecord {
  const { relatedType, relatedId } = row;
  return {
    id: row.id as Uuid,
    type: row.type,
    isTest: row.isTest,
    toEmail: row.toEmail,
    subject: row.subject,
    status: row.status,
    error: row.error,
    related:
      relatedType === null || relatedId === null
        ? null
        : { type: relatedType, id: relatedId as Uuid },
    detailId: row.detailId as Uuid | null,
    createdAt: row.createdAt,
    sentAt: row.sentAt,
  };
}

class PostgresEmailLog extends TenantRepository implements EmailLog {
  #one(id: Uuid) {
    return and(this.ofStore(emailMessages.storeId), eq(emailMessages.id, id));
  }

  async add({ related, ...email }: NewEmail, now: Date): Promise<boolean> {
    const added = await this.tx
      .insert(emailMessages)
      .values({
        ...email,
        storeId: this.storeId,
        status: 'queued',
        attempts: 0,
        relatedType: related?.type ?? null,
        relatedId: related?.id ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({ target: [emailMessages.storeId, emailMessages.dedupeKey] })
      .returning({ id: emailMessages.id });
    return added.length > 0;
  }

  async claim(
    by: { readonly id: Uuid } | { readonly dedupeKey: string },
    now: Date,
    until: Date,
  ): Promise<Claim> {
    const [row] = await this.tx
      .select()
      .from(emailMessages)
      .where(
        and(
          this.ofStore(emailMessages.storeId),
          'id' in by ? eq(emailMessages.id, by.id) : eq(emailMessages.dedupeKey, by.dedupeKey),
        ),
      )
      .for('update');
    if (row === undefined) return { kind: 'missing' };
    if (row.leasedUntil !== null && row.leasedUntil > now) {
      return { kind: 'busy', until: row.leasedUntil };
    }
    // One that failed is taken again only when somebody retries its job.
    if (row.status !== 'queued' && row.status !== 'sending' && row.status !== 'failed') {
      return { kind: 'done' };
    }
    await this.tx
      .update(emailMessages)
      .set({
        status: 'sending',
        leasedUntil: until,
        attempts: sql`${emailMessages.attempts} + 1`,
        updatedAt: now,
      })
      .where(this.#one(row.id as Uuid));
    return { kind: 'claimed', email: { ...emailOf(row), status: 'sending' } };
  }

  async sent(
    id: Uuid,
    details: { readonly subject: string; readonly provider: string; readonly messageId: string },
    now: Date,
  ): Promise<void> {
    const { subject, provider, messageId } = details;
    const outcome = { subject, provider, providerMessageId: messageId, sentAt: now };
    await this.tx
      .update(emailMessages)
      .set({ ...outcome, status: 'sent', error: null, leasedUntil: null, updatedAt: now })
      .where(and(this.#one(id), eq(emailMessages.status, 'sending')));
    // A bounce can be read before the answer of the mail server is recorded.
    await this.tx
      .update(emailMessages)
      .set(outcome)
      .where(and(this.#one(id), inArray(emailMessages.status, ['bounced', 'complained'])));
  }

  async release(
    id: Uuid,
    status: 'queued' | 'failed',
    error: string | null,
    now: Date,
  ): Promise<void> {
    await this.tx
      .update(emailMessages)
      .set({ status, error, leasedUntil: null, updatedAt: now })
      .where(and(this.#one(id), eq(emailMessages.status, 'sending')));
  }

  async returned(
    id: Uuid,
    status: 'bounced' | 'complained',
    error: string | null,
    now: Date,
  ): Promise<boolean> {
    const changed = await this.tx
      .update(emailMessages)
      .set({ status, error, leasedUntil: null, updatedAt: now })
      .where(this.#one(id))
      .returning({ id: emailMessages.id });
    return changed.length > 0;
  }

  async list({
    limit,
    after,
    status,
    type,
  }: Parameters<EmailLog['list']>[0]): Promise<readonly EmailRecord[]> {
    const rows = await this.tx
      .select()
      .from(emailMessages)
      .where(
        and(
          this.ofStore(emailMessages.storeId),
          status === undefined ? undefined : eq(emailMessages.status, status),
          type === undefined ? undefined : eq(emailMessages.type, type),
          after === null
            ? undefined
            : or(
                lt(emailMessages.createdAt, after.at),
                and(eq(emailMessages.createdAt, after.at), lt(emailMessages.id, after.id)),
              ),
        ),
      )
      .orderBy(desc(emailMessages.createdAt), desc(emailMessages.id))
      .limit(limit);
    return rows.map(emailOf);
  }

  async find(id: Uuid): Promise<EmailRecord | null> {
    const [row] = await this.tx.select().from(emailMessages).where(this.#one(id));
    return row === undefined ? null : emailOf(row);
  }

  async testsSince(since: Date): Promise<number> {
    const [row] = await this.tx
      .select({ tests: count() })
      .from(emailMessages)
      .where(
        and(
          this.ofStore(emailMessages.storeId),
          eq(emailMessages.isTest, true),
          gte(emailMessages.createdAt, since),
        ),
      );
    return row?.tests ?? 0;
  }

  async deleteBefore(before: Date, limit: number): Promise<number> {
    const old = this.tx
      .select({ id: emailMessages.id })
      .from(emailMessages)
      .where(and(this.ofStore(emailMessages.storeId), lt(emailMessages.createdAt, before)))
      .orderBy(asc(emailMessages.createdAt))
      .limit(limit);
    const deleted = await this.tx
      .delete(emailMessages)
      .where(and(this.ofStore(emailMessages.storeId), inArray(emailMessages.id, old)))
      .returning({ id: emailMessages.id });
    return deleted.length;
  }
}

class PostgresPreferences extends TenantRepository implements Preferences {
  async newOrder(): Promise<ReadonlyMap<Uuid, boolean>> {
    const rows = await this.tx
      .select({ userId: notificationPreferences.userId, wanted: notificationPreferences.newOrder })
      .from(notificationPreferences)
      .where(this.ofStore(notificationPreferences.storeId));
    // Verified boundary: user_id holds UUIDs.
    return new Map(rows.map(({ userId, wanted }) => [userId as Uuid, wanted]));
  }

  async setNewOrder(userId: Uuid, newOrder: boolean, now: Date): Promise<void> {
    await this.tx
      .insert(notificationPreferences)
      .values({ storeId: this.storeId, userId, newOrder, updatedAt: now })
      .onConflictDoUpdate({
        target: [notificationPreferences.storeId, notificationPreferences.userId],
        set: { newOrder, updatedAt: now },
      });
  }
}

export function emailLogOf(units: UnitOfWork): () => EmailLog {
  return () => new PostgresEmailLog(units.scope);
}

export function preferencesOf(units: UnitOfWork): () => Preferences {
  return () => new PostgresPreferences(units.scope);
}
