// The webhook an app has in a store (P8.3.2; ADR-027): there from its installation until it was told
// that it is over. In the open unit of work, handled with the event.
import { APP_UNINSTALLED_TOPIC, type EventEnvelope } from '@sb/contracts';
import type { Uuid } from '@sb/core';

import type { AppAddresses, AppWebhook, WebhookDependencies } from './ports.ts';
import { newDelivery } from './queueing.ts';

/** After the last attempt to tell the app. */
const KEPT_MS = 3 * 24 * 60 * 60 * 1_000;

export class AppWebhooks {
  readonly #deps: WebhookDependencies & { readonly apps: AppAddresses };

  constructor(deps: WebhookDependencies & { readonly apps: AppAddresses }) {
    this.#deps = deps;
  }

  /** Also for an app that listens to nothing: it may begin to. */
  async installed(appInstallationId: Uuid): Promise<void> {
    const { apps, clock, ids, webhooks } = this.#deps;
    if ((await this.#webhookOf(appInstallationId)) !== null) return;
    const createdBy = await apps.installedBy(appInstallationId);
    if (createdBy === null) return;
    const now = clock.now();
    await webhooks().insert({
      id: ids.next(),
      name: '',
      url: '',
      topics: [APP_UNINSTALLED_TOPIC],
      appInstallationId,
      secret: null,
      previousSecret: null,
      disabledReason: null,
      failingSince: null,
      lastDeliveredAt: null,
      sendingUntil: null,
      createdBy,
      createdAt: now,
      updatedAt: now,
    });
  }

  /** What it was not told yet it may not read any more; it hears that it is out, and nothing after. */
  async uninstalled(appInstallationId: Uuid, eventId: Uuid, event: EventEnvelope): Promise<void> {
    const { apps, clock, deliveries, requestSending, webhooks } = this.#deps;
    const webhook = await this.#webhookOf(appInstallationId);
    if (webhook === null) return;
    const { id } = webhook;
    await deliveries().cancelQueued(id);
    const record = await webhooks().findForUpdate(id);
    // From now on it goes with the first look for those that are over.
    if (record !== null) await webhooks().update({ ...record, updatedAt: clock.now() });
    if (!(await apps.of([appInstallationId])).has(appInstallationId)) return;
    await deliveries().insert([
      newDelivery(this.#deps, id, {
        eventId,
        topic: APP_UNINSTALLED_TOPIC,
        payload: JSON.stringify(event),
      }),
    ]);
    await requestSending(id);
  }

  /** Deletes those of apps that were uninstalled days ago. */
  async tidy(): Promise<number> {
    const { apps, clock, webhooks } = this.#deps;
    const every = await webhooks().ofApps();
    const over = await apps.over(
      every.map(({ appInstallationId }) => appInstallationId),
      new Date(clock.now().getTime() - KEPT_MS),
    );
    const gone = every.filter(({ appInstallationId }) => over.has(appInstallationId));
    for (const { id } of gone) await webhooks().delete(id);
    return gone.length;
  }

  async #webhookOf(appInstallationId: Uuid): Promise<AppWebhook | null> {
    const every = await this.#deps.webhooks().ofApps();
    return every.find((webhook) => webhook.appInstallationId === appInstallationId) ?? null;
  }
}
