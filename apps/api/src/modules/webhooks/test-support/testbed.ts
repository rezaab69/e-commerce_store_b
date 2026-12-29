// The webhooks module over memory, for its unit tests.
import type { Permission } from '@sb/contracts';
import { appError, createUuidV7Generator, err, manualClock, ok, type Uuid } from '@sb/core';

import type {
  AppAddress,
  AppWebhook,
  DeliveryQuery,
  DeliveryRecord,
  DeliveryRepository,
  ManagingDependencies,
  SendingDependencies,
  SendResult,
  WebhookManager,
  WebhookRecord,
  WebhookRepository,
} from '../application/ports.ts';

export const STORE = '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e0f' as Uuid;
export const OWNER = '0193a9c4-1a2b-7c3d-8e4f-000000000001' as Uuid;

class MemoryWebhooks implements WebhookRepository {
  readonly records = new Map<Uuid, WebhookRecord>();
  readonly #deliveries: MemoryDeliveries;

  constructor(deliveries: MemoryDeliveries) {
    this.#deliveries = deliveries;
  }

  lock(): Promise<void> {
    return Promise.resolve();
  }

  list(): Promise<readonly WebhookRecord[]> {
    return Promise.resolve(
      [...this.records.values()].filter(({ appInstallationId }) => appInstallationId === null),
    );
  }

  find(id: Uuid): Promise<WebhookRecord | null> {
    return Promise.resolve(this.records.get(id) ?? null);
  }

  findForUpdate(id: Uuid): Promise<WebhookRecord | null> {
    return this.find(id);
  }

  ofApps(): Promise<readonly AppWebhook[]> {
    return Promise.resolve(
      [...this.records.values()].flatMap(({ appInstallationId, id }) =>
        appInstallationId === null ? [] : [{ id, appInstallationId }],
      ),
    );
  }

  async listening(topic: string): Promise<readonly Uuid[]> {
    return (await this.list())
      .filter(({ disabledReason, topics }) => disabledReason === null && topics.includes(topic))
      .map(({ id }) => id);
  }

  insert(webhook: WebhookRecord): Promise<void> {
    this.records.set(webhook.id, webhook);
    return Promise.resolve();
  }

  update(webhook: WebhookRecord): Promise<void> {
    return this.insert(webhook);
  }

  delete(id: Uuid): Promise<void> {
    this.records.delete(id);
    this.#deliveries.records = this.#deliveries.records.filter(({ webhookId }) => webhookId !== id);
    return Promise.resolve();
  }
}

class MemoryDeliveries implements DeliveryRepository {
  records: DeliveryRecord[] = [];

  insert(deliveries: readonly DeliveryRecord[]): Promise<void> {
    this.records.push(...deliveries);
    return Promise.resolve();
  }

  update(delivery: DeliveryRecord): Promise<void> {
    this.records = this.records.map((record) => (record.id === delivery.id ? delivery : record));
    return Promise.resolve();
  }

  find(webhookId: Uuid, id: Uuid): Promise<DeliveryRecord | null> {
    return Promise.resolve(this.#of(webhookId).find((record) => record.id === id) ?? null);
  }

  list(webhookId: Uuid, query: DeliveryQuery): Promise<readonly DeliveryRecord[]> {
    return Promise.resolve(
      this.#of(webhookId)
        .filter(({ status }) => query.status === undefined || status === query.status)
        .toReversed()
        .slice(0, query.limit),
    );
  }

  due(webhookId: Uuid, now: Date, limit: number): Promise<readonly DeliveryRecord[]> {
    return Promise.resolve(
      this.#of(webhookId)
        .filter(({ nextAttemptAt }) => nextAttemptAt !== null && nextAttemptAt <= now)
        .slice(0, limit),
    );
  }

  nextDue(webhookId: Uuid): Promise<Date | null> {
    const waiting = this.#of(webhookId).flatMap(({ nextAttemptAt }) => nextAttemptAt ?? []);
    return Promise.resolve(waiting.toSorted((a, b) => a.getTime() - b.getTime())[0] ?? null);
  }

  overdue(before: Date): Promise<readonly Uuid[]> {
    const late = this.records.filter(
      ({ nextAttemptAt }) => nextAttemptAt !== null && nextAttemptAt < before,
    );
    return Promise.resolve([...new Set(late.map(({ webhookId }) => webhookId))]);
  }

  cancelQueued(webhookId: Uuid): Promise<void> {
    this.records = this.records.map((record) =>
      record.webhookId === webhookId && record.status === 'queued'
        ? { ...record, status: 'cancelled', nextAttemptAt: null }
        : record,
    );
    return Promise.resolve();
  }

  #of(id: Uuid): readonly DeliveryRecord[] {
    return this.records.filter(({ webhookId }) => webhookId === id);
  }
}

export function managerWith(...permissions: readonly Permission[]): WebhookManager {
  return { userId: OWNER, permissions: new Set<Permission>(['apps:manage', ...permissions]) };
}

interface SentRequest {
  readonly url: string;
  readonly body: string;
  readonly headers: Readonly<Record<string, string>>;
}

interface WebhooksTestbed {
  readonly clock: ReturnType<typeof manualClock>;
  readonly webhooks: MemoryWebhooks;
  readonly deliveries: MemoryDeliveries;
  readonly plan: { included: boolean };
  /** What the worker was asked to send, and when. */
  readonly asked: { readonly webhookId: Uuid; readonly at: Date | undefined }[];
  readonly requests: SentRequest[];
  /** What the address answers. */
  readonly address: { answer: (request: SentRequest) => SendResult | Promise<SendResult> };
  readonly gaveUp: WebhookRecord[];
  /** The apps that listen, by installation; one that is `over` was uninstalled then. */
  readonly apps: Map<Uuid, AppAddress & { readonly over?: Date }>;
  readonly deps: ManagingDependencies & SendingDependencies;
}

export function webhooksTestbed(): WebhooksTestbed {
  const clock = manualClock('2026-12-28T10:00:00.000Z');
  const deliveries = new MemoryDeliveries();
  const webhooks = new MemoryWebhooks(deliveries);
  const plan = { included: true };
  const asked: WebhooksTestbed['asked'] = [];
  const requests: SentRequest[] = [];
  const address: WebhooksTestbed['address'] = { answer: () => ({ status: 200 }) };
  const gaveUp: WebhookRecord[] = [];
  const apps: WebhooksTestbed['apps'] = new Map();
  let made = 0;
  return {
    apps,
    clock,
    webhooks,
    deliveries,
    plan,
    asked,
    requests,
    address,
    gaveUp,
    deps: {
      clock,
      ids: createUuidV7Generator(),
      webhooks: () => webhooks,
      deliveries: () => deliveries,
      vault: {
        seal: (_webhookId, secret) =>
          Promise.resolve({ ciphertext: Buffer.from(secret), keyId: 'test' }),
        open: (_storeId, _webhookId, { ciphertext }) => Promise.resolve(ciphertext.toString()),
      },
      requestSending: (webhookId, at) => {
        asked.push({ webhookId, at });
        return Promise.resolve();
      },
      createSecret: () => {
        made += 1;
        return `whsec_${String(made).padStart(43, '0')}`;
      },
      isAllowedUrl: (url) => !url.includes('private'),
      assertIncluded: () =>
        Promise.resolve(
          plan.included ? ok(undefined) : err(appError('plan_limit_exceeded', 'Not in the plan.')),
        ),
      send: async (url, body, headers) => {
        const request = { url, body, headers };
        requests.push(request);
        return address.answer(request);
      },
      apps: {
        of: (ids) => Promise.resolve(new Map([...apps].filter(([id]) => ids.includes(id)))),
        secretsOf: (id) => Promise.resolve([`secret of ${id}`]),
        installedBy: () => Promise.resolve(OWNER),
        over: (ids, before) =>
          Promise.resolve(
            new Set(
              [...apps].flatMap(([id, { over }]) =>
                ids.includes(id) && over !== undefined && over < before ? [id] : [],
              ),
            ),
          ),
      },
      gaveUp: (webhook) => {
        gaveUp.push(webhook);
        return Promise.resolve();
      },
    },
  };
}
