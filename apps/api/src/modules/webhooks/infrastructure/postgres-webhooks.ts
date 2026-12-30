// `tenant.webhooks` and `tenant.webhook_deliveries` (data model §9), in the open unit of work of a
// store.
import type { Uuid } from '@sb/core';
import { webhookDeliveries, webhooks } from '@sb/db';
import { and, asc, desc, eq, isNotNull, isNull, lt, lte, min, type SQL, sql } from 'drizzle-orm';

import { keysetAfter } from '../../../runtime/database/keyset.ts';
import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type {
  AppWebhook,
  DeliveryQuery,
  DeliveryRecord,
  DeliveryRepository,
  WebhookRecord,
  WebhookRepository,
} from '../application/ports.ts';

function webhookOf(row: typeof webhooks.$inferSelect): WebhookRecord {
  const { previousSecretEncrypted, previousSecretExpiresAt, previousSecretKeyId } = row;
  return {
    // Verified boundary: identifiers are UUIDs, and a check constraint lists the reasons.
    id: row.id as Uuid,
    name: row.name,
    url: row.url,
    topics: row.topics,
    appInstallationId: row.appInstallationId as Uuid | null,
    secret:
      row.secretEncrypted === null || row.secretKeyId === null
        ? null
        : { ciphertext: row.secretEncrypted, keyId: row.secretKeyId },
    previousSecret:
      previousSecretEncrypted === null ||
      previousSecretKeyId === null ||
      previousSecretExpiresAt === null
        ? null
        : {
            ciphertext: previousSecretEncrypted,
            keyId: previousSecretKeyId,
            until: previousSecretExpiresAt,
          },
    disabledReason: row.disabledReason as WebhookRecord['disabledReason'],
    failingSince: row.failingSince,
    lastDeliveredAt: row.lastDeliveredAt,
    sendingUntil: row.sendingUntil,
    createdBy: row.createdBy as Uuid,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function valuesOf(webhook: WebhookRecord) {
  const { secret, previousSecret, topics, ...columns } = webhook;
  return {
    ...columns,
    topics: [...topics],
    enabled: webhook.disabledReason === null,
    secretEncrypted: secret?.ciphertext ?? null,
    secretKeyId: secret?.keyId ?? null,
    previousSecretEncrypted: previousSecret?.ciphertext ?? null,
    previousSecretKeyId: previousSecret?.keyId ?? null,
    previousSecretExpiresAt: previousSecret?.until ?? null,
  };
}

function deliveryOf(row: typeof webhookDeliveries.$inferSelect): DeliveryRecord {
  const record: Partial<typeof row> = { ...row };
  delete record.storeId;
  // Verified boundary: identifiers are UUIDs, and the module writes no other status or failure.
  return record as DeliveryRecord;
}

export class PostgresWebhooks extends TenantRepository implements WebhookRepository {
  async lock(): Promise<void> {
    await this.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`webhooks:${this.storeId}`}, 0))`,
    );
  }

  async list(): Promise<readonly WebhookRecord[]> {
    const rows = await this.tx
      .select()
      .from(webhooks)
      .where(and(this.ofStore(webhooks.storeId), isNull(webhooks.appInstallationId)))
      .orderBy(asc(webhooks.createdAt), asc(webhooks.id));
    return rows.map(webhookOf);
  }

  async ofApps(): Promise<readonly AppWebhook[]> {
    const rows = await this.tx
      .select({ id: webhooks.id, appInstallationId: webhooks.appInstallationId })
      .from(webhooks)
      .where(and(this.ofStore(webhooks.storeId), isNotNull(webhooks.appInstallationId)))
      .orderBy(asc(webhooks.id));
    return rows.flatMap(({ appInstallationId, id }) =>
      appInstallationId === null
        ? []
        : [{ id: id as Uuid, appInstallationId: appInstallationId as Uuid }],
    );
  }

  async find(id: Uuid): Promise<WebhookRecord | null> {
    const [row] = await this.tx.select().from(webhooks).where(this.#is(id));
    return row === undefined ? null : webhookOf(row);
  }

  async findForUpdate(id: Uuid): Promise<WebhookRecord | null> {
    const [row] = await this.tx.select().from(webhooks).where(this.#is(id)).for('update');
    return row === undefined ? null : webhookOf(row);
  }

  async listening(topic: string): Promise<readonly Uuid[]> {
    const rows = await this.tx
      .select({ id: webhooks.id })
      .from(webhooks)
      .where(
        and(
          this.ofStore(webhooks.storeId),
          isNull(webhooks.appInstallationId),
          eq(webhooks.enabled, true),
          sql`${topic} = any(${webhooks.topics})`,
        ),
      )
      .orderBy(asc(webhooks.id));
    return rows.map(({ id }) => id as Uuid);
  }

  async insert(webhook: WebhookRecord): Promise<void> {
    await this.tx.insert(webhooks).values({ ...valuesOf(webhook), storeId: this.storeId });
  }

  async update(webhook: WebhookRecord): Promise<void> {
    const { id, ...values } = valuesOf(webhook);
    await this.tx.update(webhooks).set(values).where(this.#is(id));
  }

  async delete(id: Uuid): Promise<void> {
    await this.tx.delete(webhooks).where(this.#is(id));
  }

  #is(id: Uuid): SQL | undefined {
    return and(this.ofStore(webhooks.storeId), eq(webhooks.id, id));
  }
}

export class PostgresDeliveries extends TenantRepository implements DeliveryRepository {
  async insert(deliveries: readonly DeliveryRecord[]): Promise<void> {
    if (deliveries.length === 0) return;
    await this.tx
      .insert(webhookDeliveries)
      .values(deliveries.map((delivery) => ({ ...delivery, storeId: this.storeId })));
  }

  async update(delivery: DeliveryRecord): Promise<void> {
    await this.tx
      .update(webhookDeliveries)
      .set({
        status: delivery.status,
        attempts: delivery.attempts,
        responseStatus: delivery.responseStatus,
        failure: delivery.failure,
        durationMs: delivery.durationMs,
        lastAttemptAt: delivery.lastAttemptAt,
        nextAttemptAt: delivery.nextAttemptAt,
      })
      .where(and(this.#of(delivery.webhookId), eq(webhookDeliveries.id, delivery.id)));
  }

  async find(webhookId: Uuid, id: Uuid): Promise<DeliveryRecord | null> {
    const [row] = await this.tx
      .select()
      .from(webhookDeliveries)
      .where(and(this.#of(webhookId), eq(webhookDeliveries.id, id)));
    return row === undefined ? null : deliveryOf(row);
  }

  async list(webhookId: Uuid, query: DeliveryQuery): Promise<readonly DeliveryRecord[]> {
    const rows = await this.tx
      .select()
      .from(webhookDeliveries)
      .where(
        and(
          this.#of(webhookId),
          keysetAfter(
            [webhookDeliveries.createdAt, webhookDeliveries.id],
            'desc',
            query.after === null ? null : [query.after.at, query.after.id],
          ),
          query.status === undefined ? undefined : eq(webhookDeliveries.status, query.status),
        ),
      )
      .orderBy(desc(webhookDeliveries.createdAt), desc(webhookDeliveries.id))
      .limit(query.limit);
    return rows.map(deliveryOf);
  }

  async due(webhookId: Uuid, now: Date, limit: number): Promise<readonly DeliveryRecord[]> {
    const rows = await this.tx
      .select()
      .from(webhookDeliveries)
      .where(and(this.#queued(webhookId), lte(webhookDeliveries.nextAttemptAt, now)))
      .orderBy(asc(webhookDeliveries.nextAttemptAt), asc(webhookDeliveries.id))
      .limit(limit);
    return rows.map(deliveryOf);
  }

  async nextDue(webhookId: Uuid): Promise<Date | null> {
    const [row] = await this.tx
      .select({ next: min(webhookDeliveries.nextAttemptAt) })
      .from(webhookDeliveries)
      .where(this.#queued(webhookId));
    return row?.next ?? null;
  }

  async overdue(before: Date): Promise<readonly Uuid[]> {
    const rows = await this.tx
      .selectDistinct({ id: webhookDeliveries.webhookId })
      .from(webhookDeliveries)
      .where(
        and(
          this.ofStore(webhookDeliveries.storeId),
          eq(webhookDeliveries.status, 'queued'),
          isNotNull(webhookDeliveries.nextAttemptAt),
          lt(webhookDeliveries.nextAttemptAt, before),
        ),
      );
    return rows.map(({ id }) => id as Uuid);
  }

  async cancelQueued(webhookId: Uuid): Promise<void> {
    await this.tx
      .update(webhookDeliveries)
      .set({ status: 'cancelled', nextAttemptAt: null })
      .where(this.#queued(webhookId));
  }

  #of(webhookId: Uuid): SQL | undefined {
    return and(this.ofStore(webhookDeliveries.storeId), eq(webhookDeliveries.webhookId, webhookId));
  }

  #queued(webhookId: Uuid): SQL | undefined {
    return and(this.#of(webhookId), eq(webhookDeliveries.status, 'queued'));
  }
}
