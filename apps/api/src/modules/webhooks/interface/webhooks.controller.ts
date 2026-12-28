// Webhooks in the Admin API (P8-WP2). The tenant interceptor admits the caller, checks the permission
// and opens the store's unit of work.
import { Controller } from '@nestjs/common';
import {
  createWebhook,
  deleteWebhook,
  getWebhookDelivery,
  listWebhookDeliveries,
  listWebhooks,
  replayWebhookDelivery,
  rotateWebhookSecret,
  type RouteInput,
  type RouteReplyBody,
  testWebhook,
  updateWebhook,
} from '@sb/contracts';
import {
  decodeTypeId,
  encodeTypeId,
  ID_PREFIXES,
  invariant,
  notFoundError,
  type Uuid,
} from '@sb/core';
import { z } from 'zod';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { DeliveryRecord, WebhookManager, WebhookRecord } from '../application/ports.ts';
import { Webhooks, type WebhookWithSecret } from '../application/webhooks.ts';

type WebhookBody = RouteReplyBody<typeof updateWebhook, 200>;
type SecretBody = RouteReplyBody<typeof createWebhook, 201>;
type DeliveryBody = RouteReplyBody<typeof testWebhook, 202>;

const SORT = 'createdAt:desc';
const POSITION = z.tuple([z.coerce.date(), z.uuid()]);

function uuidOf(kind: 'webhook' | 'webhookDelivery', id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES[kind], id);
  if (!decoded.ok) throw new AppErrorException(notFoundError('Webhook'));
  return decoded.value;
}

/** A token cannot manage webhooks: `apps:manage` is no permission of one. */
function managerOf({ actor }: StoreContext): WebhookManager {
  invariant(actor.kind === 'user', 'Only people manage webhooks');
  return { userId: actor.userId, permissions: actor.permissions };
}

function webhookBody(webhook: WebhookRecord): WebhookBody {
  return {
    id: encodeTypeId(ID_PREFIXES.webhook, webhook.id),
    name: webhook.name,
    url: webhook.url,
    topics: [...webhook.topics],
    enabled: webhook.disabledReason === null,
    disabledReason: webhook.disabledReason,
    failingSince: webhook.failingSince?.toISOString() ?? null,
    lastDeliveredAt: webhook.lastDeliveredAt?.toISOString() ?? null,
    createdAt: webhook.createdAt.toISOString(),
  };
}

const withSecret = ({ webhook, secret }: WebhookWithSecret): SecretBody => ({
  webhook: webhookBody(webhook),
  secret,
});

function deliveryBody(delivery: DeliveryRecord): DeliveryBody {
  const { attempts, durationMs, failure, replayOf, responseStatus, status, topic } = delivery;
  return {
    id: encodeTypeId(ID_PREFIXES.webhookDelivery, delivery.id),
    eventId: encodeTypeId(ID_PREFIXES.event, delivery.eventId),
    topic,
    status,
    attempts,
    responseStatus,
    failure,
    durationMs,
    replayOf: replayOf === null ? null : encodeTypeId(ID_PREFIXES.webhookDelivery, replayOf),
    createdAt: delivery.createdAt.toISOString(),
    lastAttemptAt: delivery.lastAttemptAt?.toISOString() ?? null,
    nextAttemptAt: delivery.nextAttemptAt?.toISOString() ?? null,
  };
}

@Controller()
export class WebhooksController {
  readonly #webhooks: Webhooks;

  constructor(webhooks: Webhooks) {
    this.#webhooks = webhooks;
  }

  @Endpoint(listWebhooks)
  async list(): Promise<RouteReplyBody<typeof listWebhooks, 200>> {
    return { data: (await this.#webhooks.list()).map(webhookBody) };
  }

  @Endpoint(createWebhook)
  async create(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body }: RouteInput<typeof createWebhook>,
  ): Promise<SecretBody> {
    const made = orProblem(await this.#webhooks.create(store.storeId, managerOf(store), body));
    // The answer names the webhook inside `webhook`, where the interceptor does not look.
    noteAudit({ name: made.webhook.name, url: made.webhook.url, topics: made.webhook.topics });
    return withSecret(made);
  }

  @Endpoint(updateWebhook)
  async update(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, body }: RouteInput<typeof updateWebhook>,
  ): Promise<WebhookBody> {
    const id = uuidOf('webhook', params.webhookId);
    const webhook = orProblem(await this.#webhooks.update(id, managerOf(store), body));
    noteAudit({ name: webhook.name, url: webhook.url, topics: webhook.topics });
    return webhookBody(webhook);
  }

  @Endpoint(rotateWebhookSecret)
  async rotateSecret(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof rotateWebhookSecret>,
  ): Promise<RouteReplyBody<typeof rotateWebhookSecret, 200>> {
    const id = uuidOf('webhook', params.webhookId);
    const rotated = orProblem(await this.#webhooks.rotateSecret(id, managerOf(store)));
    noteAudit({ name: rotated.webhook.name });
    return withSecret(rotated);
  }

  @Endpoint(deleteWebhook)
  async delete(@ContractInput() { params }: RouteInput<typeof deleteWebhook>): Promise<void> {
    const { name } = orProblem(await this.#webhooks.delete(uuidOf('webhook', params.webhookId)));
    noteAudit({ name });
  }

  @Endpoint(testWebhook)
  async test(
    @CurrentStore() { storeId }: StoreContext,
    @ContractInput() { params }: RouteInput<typeof testWebhook>,
  ): Promise<DeliveryBody> {
    const id = uuidOf('webhook', params.webhookId);
    return deliveryBody(orProblem(await this.#webhooks.test(storeId, id)));
  }

  @Endpoint(listWebhookDeliveries)
  async deliveries(
    @ContractInput() { params, query }: RouteInput<typeof listWebhookDeliveries>,
  ): Promise<RouteReplyBody<typeof listWebhookDeliveries, 200>> {
    const position = orProblem(decodeCursor(query.cursor, SORT, POSITION));
    const found = orProblem(
      await this.#webhooks.deliveries(uuidOf('webhook', params.webhookId), {
        // Verified boundary: the cursor's schema checked that the identifier is a UUID.
        after: position === null ? null : { at: position[0], id: position[1] as Uuid },
        limit: query.limit + 1,
        status: query.status,
      }),
    );
    const { data, page } = pageOf(found, query.limit, SORT, ({ createdAt, id }) => [
      createdAt.toISOString(),
      id,
    ]);
    return { data: data.map(deliveryBody), page };
  }

  @Endpoint(getWebhookDelivery)
  async delivery(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof getWebhookDelivery>,
  ): Promise<RouteReplyBody<typeof getWebhookDelivery, 200>> {
    const found = orProblem(
      await this.#webhooks.delivery(
        uuidOf('webhook', params.webhookId),
        managerOf(store),
        uuidOf('webhookDelivery', params.webhookDeliveryId),
      ),
    );
    return { ...deliveryBody(found), payload: found.payload };
  }

  @Endpoint(replayWebhookDelivery)
  async replay(
    @ContractInput() { params }: RouteInput<typeof replayWebhookDelivery>,
  ): Promise<DeliveryBody> {
    const replayed = await this.#webhooks.replay(
      uuidOf('webhook', params.webhookId),
      uuidOf('webhookDelivery', params.webhookDeliveryId),
    );
    return deliveryBody(orProblem(replayed));
  }
}
