// Apps that come and go (P8.3.2): the webhook each has in the store.
import { appInstalled, appUninstalled, type EventEnvelope } from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES } from '@sb/core';
import { UnrecoverableError } from 'bullmq';

import type { EventSubscriber } from '../../../runtime/events/subscriber.ts';
import type { AppWebhooks } from '../application/app-webhooks.ts';

export class AppWebhooksSubscriber implements EventSubscriber {
  readonly name = 'webhooks.follow_apps';
  readonly events = [appInstalled, appUninstalled];
  readonly #webhooks: Pick<AppWebhooks, 'installed' | 'uninstalled'>;

  constructor(webhooks: Pick<AppWebhooks, 'installed' | 'uninstalled'>) {
    this.#webhooks = webhooks;
  }

  async handle(event: EventEnvelope): Promise<void> {
    const id = decodeTypeId(ID_PREFIXES.event, event.id);
    const installation = decodeTypeId(
      ID_PREFIXES.appInstallation,
      String(Reflect.get(Object(event.data), 'installationId')),
    );
    if (!id.ok || !installation.ok) {
      throw new UnrecoverableError(`${event.id} names no installation`);
    }
    await (event.type === appInstalled.type
      ? this.#webhooks.installed(installation.value)
      : this.#webhooks.uninstalled(installation.value, id.value, event));
  }
}
