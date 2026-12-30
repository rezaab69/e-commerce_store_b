// A store's webhooks (API-005): made, changed, tried out and deleted by staff who may manage apps, in
// the open unit of work, with the log of what was sent. Nobody has events sent anywhere whose data
// they may not read themselves.
import {
  WEBHOOK_TEST_TOPIC,
  WEBHOOK_TOPIC_NAMES,
  WEBHOOK_TOPICS,
  WEBHOOKS_MAX,
} from '@sb/contracts';
import {
  appError,
  encodeTypeId,
  err,
  ID_PREFIXES,
  notFoundError,
  ok,
  type Uuid,
  validationError,
} from '@sb/core';

import { newDelivery } from './queueing.ts';
import type {
  DeliveryQuery,
  DeliveryRecord,
  ManagingDependencies,
  Outcome,
  WebhookManager,
  WebhookRecord,
} from './ports.ts';

/** For how long both secrets sign after a rotation. */
const OVERLAP_MS = 24 * 3_600_000;

const NOT_FOUND = notFoundError('Webhook');
const DELIVERY_NOT_FOUND = notFoundError('Webhook delivery');

const TOO_MANY = appError(
  'conflict',
  `A store has at most ${String(WEBHOOKS_MAX)} webhooks. Delete one first.`,
);

const SWITCHED_OFF = appError('conflict', 'This webhook is switched off. Switch it on first.');

const BAD_URL = validationError([
  {
    path: 'url',
    code: 'invalid_url',
    message: 'Give a public https address on the standard port, without a user name or password.',
  },
]);

export interface WebhookWithSecret {
  readonly webhook: WebhookRecord;
  readonly secret: string;
}

/** In the catalog's order and without repeats. */
const inOrder = (topics: readonly string[]): readonly string[] =>
  WEBHOOK_TOPIC_NAMES.filter((topic) => topics.includes(topic));

export class Webhooks {
  readonly #deps: ManagingDependencies;

  constructor(deps: ManagingDependencies) {
    this.#deps = deps;
  }

  list(): Promise<readonly WebhookRecord[]> {
    return this.#deps.webhooks().list();
  }

  async create(
    storeId: Uuid,
    manager: WebhookManager,
    request: { readonly name: string; readonly url: string; readonly topics: readonly string[] },
  ): Outcome<WebhookWithSecret> {
    const { clock, ids, vault } = this.#deps;
    const included = await this.#deps.assertIncluded(storeId);
    if (!included.ok) return included;
    if (!this.#deps.isAllowedUrl(request.url)) return err(BAD_URL);
    const allowed = mayRead(manager, request.topics);
    if (!allowed.ok) return allowed;
    const webhooks = this.#deps.webhooks();
    await webhooks.lock();
    if ((await webhooks.list()).length >= WEBHOOKS_MAX) return err(TOO_MANY);
    const id = ids.next();
    const secret = this.#deps.createSecret();
    const now = clock.now();
    const webhook: WebhookRecord = {
      id,
      name: request.name,
      url: request.url,
      topics: inOrder(request.topics),
      appInstallationId: null,
      secret: await vault.seal(id, secret),
      previousSecret: null,
      disabledReason: null,
      failingSince: null,
      lastDeliveredAt: null,
      sendingUntil: null,
      createdBy: manager.userId,
      createdAt: now,
      updatedAt: now,
    };
    await webhooks.insert(webhook);
    return ok({ webhook, secret });
  }

  async update(
    id: Uuid,
    manager: WebhookManager,
    request: {
      readonly name?: string | undefined;
      readonly url?: string | undefined;
      readonly topics?: readonly string[] | undefined;
      readonly enabled?: boolean | undefined;
    },
  ): Outcome<WebhookRecord> {
    const webhooks = this.#deps.webhooks();
    const webhook = ownOnly(await webhooks.findForUpdate(id));
    if (webhook === null) return err(NOT_FOUND);
    const moves = request.url !== undefined && request.url !== webhook.url;
    if (moves && !this.#deps.isAllowedUrl(request.url)) return err(BAD_URL);
    // Whoever moves a webhook decides where all of its events go, not only the new ones.
    const sees = moves
      ? (request.topics ?? webhook.topics)
      : (request.topics ?? []).filter((topic) => !webhook.topics.includes(topic));
    const allowed = mayRead(manager, sees);
    if (!allowed.ok) return allowed;
    const enabled = request.enabled ?? webhook.disabledReason === null;
    const turned = enabled !== (webhook.disabledReason === null);
    const updated: WebhookRecord = {
      ...webhook,
      name: request.name ?? webhook.name,
      url: request.url ?? webhook.url,
      topics: inOrder(request.topics ?? webhook.topics),
      disabledReason: enabled ? null : (webhook.disabledReason ?? 'switched_off'),
      // A new address, or one that somebody says works again, starts anew.
      failingSince: moves || turned ? null : webhook.failingSince,
      updatedAt: this.#deps.clock.now(),
    };
    await webhooks.update(updated);
    if (!enabled) await this.#deps.deliveries().cancelQueued(id);
    return ok(updated);
  }

  /** Whoever rotates a secret can sign as the platform, so they must be allowed to read it all. */
  async rotateSecret(id: Uuid, manager: WebhookManager): Outcome<WebhookWithSecret> {
    const { clock, vault } = this.#deps;
    const webhooks = this.#deps.webhooks();
    const webhook = ownOnly(await webhooks.findForUpdate(id));
    if (webhook === null) return err(NOT_FOUND);
    const allowed = mayRead(manager, webhook.topics);
    if (!allowed.ok) return allowed;
    const secret = this.#deps.createSecret();
    const now = clock.now();
    const rotated: WebhookRecord = {
      ...webhook,
      secret: await vault.seal(id, secret),
      previousSecret: webhook.secret && {
        ...webhook.secret,
        until: new Date(now.getTime() + OVERLAP_MS),
      },
      updatedAt: now,
    };
    await webhooks.update(rotated);
    return ok({ webhook: rotated, secret });
  }

  /** Answers the name of the webhook that is gone, for the audit log. */
  async delete(id: Uuid): Outcome<{ readonly name: string }> {
    const webhooks = this.#deps.webhooks();
    const webhook = ownOnly(await webhooks.findForUpdate(id));
    if (webhook === null) return err(NOT_FOUND);
    await webhooks.delete(id);
    return ok({ name: webhook.name });
  }

  async test(storeId: Uuid, id: Uuid): Outcome<DeliveryRecord> {
    const eventId = this.#deps.ids.next();
    const body = {
      id: encodeTypeId(ID_PREFIXES.event, eventId),
      type: WEBHOOK_TEST_TOPIC,
      version: 1,
      storeId: encodeTypeId(ID_PREFIXES.store, storeId),
      occurredAt: this.#deps.clock.now().toISOString(),
      actor: { type: 'system', id: null },
      data: { webhookId: encodeTypeId(ID_PREFIXES.webhook, id) },
    };
    return this.#queue(id, { eventId, topic: WEBHOOK_TEST_TOPIC, payload: JSON.stringify(body) });
  }

  async deliveries(id: Uuid, query: DeliveryQuery): Outcome<readonly DeliveryRecord[]> {
    if (ownOnly(await this.#deps.webhooks().find(id)) === null) return err(NOT_FOUND);
    return ok(await this.#deps.deliveries().list(id, query));
  }

  /** One delivery with its payload, for a person who may read what is in it. */
  async delivery(id: Uuid, manager: WebhookManager, deliveryId: Uuid): Outcome<DeliveryRecord> {
    const found = await this.#delivery(id, deliveryId);
    if (!found.ok) return found;
    const allowed = mayRead(manager, [found.value.topic]);
    return allowed.ok ? found : allowed;
  }

  async replay(id: Uuid, deliveryId: Uuid): Outcome<DeliveryRecord> {
    const found = await this.#delivery(id, deliveryId);
    if (!found.ok) return found;
    const { eventId, topic, payload } = found.value;
    return this.#queue(id, { eventId, topic, payload, replayOf: deliveryId });
  }

  async #delivery(id: Uuid, deliveryId: Uuid): Outcome<DeliveryRecord> {
    if (ownOnly(await this.#deps.webhooks().find(id)) === null) return err(DELIVERY_NOT_FOUND);
    const delivery = await this.#deps.deliveries().find(id, deliveryId);
    return delivery === null ? err(DELIVERY_NOT_FOUND) : ok(delivery);
  }

  async #queue(
    id: Uuid,
    event: Pick<DeliveryRecord, 'eventId' | 'topic' | 'payload'> & { readonly replayOf?: Uuid },
  ): Outcome<DeliveryRecord> {
    const webhook = ownOnly(await this.#deps.webhooks().findForUpdate(id));
    if (webhook === null) return err(NOT_FOUND);
    if (webhook.disabledReason !== null) return err(SWITCHED_OFF);
    const delivery = newDelivery(this.#deps, id, event);
    await this.#deps.deliveries().insert([delivery]);
    await this.#deps.requestSending(id);
    return ok(delivery);
  }
}

/** Those of apps are their makers' affair, and unknown here. */
const ownOnly = (webhook: WebhookRecord | null): WebhookRecord | null =>
  webhook?.appInstallationId === null ? webhook : null;

function mayRead(
  { permissions }: WebhookManager,
  topics: readonly string[],
): Awaited<Outcome<void>> {
  const missing = WEBHOOK_TOPICS.find(
    ({ topic, permission }) => topics.includes(topic) && !permissions.has(permission),
  );
  return missing === undefined
    ? ok(undefined)
    : err(
        appError('forbidden', 'You may not read the data of these events yourself.', {
          meta: { permission: missing.permission },
        }),
      );
}
