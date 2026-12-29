// Sending what is due to one webhook (API-005; API design §11.3). A run takes a few deliveries, sends
// them at the same time outside every transaction, and writes down what came of them; what is left
// is for the next run, behind the webhooks of others. One run at a time for each webhook, held by a
// lease on its row: an address that is slow keeps nobody else waiting, and gets no more than a few
// requests at once. A worker that dies after sending sends again: receivers know an event by its
// identifier.
import { WEBHOOK_HEADERS, WEBHOOK_TEST_TOPIC } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant, type Uuid } from '@sb/core';

import { failsForTooLong, nextAttemptAt } from './retries.ts';
import { signatureHeader } from './signature.ts';
import type { DeliveryRecord, SendingDependencies, SendResult, WebhookRecord } from './ports.ts';

/** How many requests an address gets at once. */
export const BATCH = 5;
/** Longer than a batch can take. */
const LEASE_MS = 30_000;

type Step = <T>(fn: () => Promise<T>) => Promise<T>;

interface Attempt {
  readonly delivery: DeliveryRecord;
  readonly result: SendResult;
  readonly durationMs: number;
}

export interface SendingReport {
  readonly sent: number;
  readonly failed: number;
  /** When there is more to send; null for nothing. */
  readonly next: Date | null;
}

const NOTHING: SendingReport = { sent: 0, failed: 0, next: null };

export class SendDeliveries {
  readonly #deps: SendingDependencies;

  constructor(deps: SendingDependencies) {
    this.#deps = deps;
  }

  /** `inStore` runs a step in a unit of work of the store. */
  async execute(storeId: Uuid, webhookId: Uuid, inStore: Step): Promise<SendingReport> {
    const taken = await inStore(() => this.#take(webhookId));
    if (taken === null) return NOTHING;
    if (taken.batch.length === 0) return { ...NOTHING, next: taken.next };
    const { webhook, batch } = taken;
    const secrets = taken.secrets ?? (await this.#secrets(storeId, webhook));
    const attempts = await Promise.all(
      batch.map((delivery) => this.#send(storeId, webhook.url, secrets, delivery)),
    );
    const next = await inStore(() => this.#finish(webhookId, attempts));
    const sent = attempts.filter(({ result }) => arrived(result)).length;
    return { sent, failed: attempts.length - sent, next };
  }

  async #take(webhookId: Uuid): Promise<{
    readonly webhook: WebhookRecord;
    readonly batch: readonly DeliveryRecord[];
    readonly next: Date | null;
    /** An app's, read with its address. */
    readonly secrets?: readonly string[];
  } | null> {
    const now = this.#deps.clock.now();
    const webhook = await this.#deps.webhooks().findForUpdate(webhookId);
    if (webhook?.disabledReason !== null) return null;
    // Whoever is sending looks for more before they let go.
    if (webhook.sendingUntil !== null && webhook.sendingUntil > now) return null;
    const deliveries = this.#deps.deliveries();
    const batch = await deliveries.due(webhookId, now, BATCH);
    if (batch.length === 0) {
      return { webhook, batch, next: await deliveries.nextDue(webhookId) };
    }
    const app = webhook.appInstallationId === null ? null : await this.#app(webhook);
    if (app === 'gone') {
      await deliveries.cancelQueued(webhookId);
      return null;
    }
    await this.#deps
      .webhooks()
      .update({ ...webhook, sendingUntil: new Date(now.getTime() + LEASE_MS) });
    return app === null
      ? { webhook, batch, next: null }
      : { webhook: { ...webhook, url: app.url }, batch, next: null, secrets: app.secrets };
  }

  /** Where an app listens now, and what signs for it. */
  async #app({
    appInstallationId,
  }: WebhookRecord): Promise<
    { readonly url: string; readonly secrets: readonly string[] } | 'gone'
  > {
    invariant(appInstallationId !== null, 'The webhook of an app names it');
    const { apps } = this.#deps;
    const address = (await apps.of([appInstallationId])).get(appInstallationId);
    if (address === undefined) return 'gone';
    return { url: address.url, secrets: await apps.secretsOf(appInstallationId) };
  }

  async #secrets(storeId: Uuid, webhook: WebhookRecord): Promise<readonly string[]> {
    const { clock, vault } = this.#deps;
    const { previousSecret: previous } = webhook;
    // nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- checks that a secret is stored; the text is a message
    invariant(webhook.secret !== null, 'A merchant’s webhook has a secret');
    const sealed = [
      webhook.secret,
      ...(previous !== null && previous.until > clock.now() ? [previous] : []),
    ];
    return Promise.all(sealed.map((secret) => vault.open(storeId, webhook.id, secret)));
  }

  async #send(
    storeId: Uuid,
    url: string,
    secrets: readonly string[],
    delivery: DeliveryRecord,
  ): Promise<Attempt> {
    const { clock, send } = this.#deps;
    const started = clock.now();
    const result = await send(url, delivery.payload, {
      'content-type': 'application/json; charset=utf-8',
      [WEBHOOK_HEADERS.topic]: delivery.topic,
      [WEBHOOK_HEADERS.event]: encodeTypeId(ID_PREFIXES.event, delivery.eventId),
      [WEBHOOK_HEADERS.store]: encodeTypeId(ID_PREFIXES.store, storeId),
      [WEBHOOK_HEADERS.signature]: signatureHeader(secrets, started, delivery.payload),
    });
    return { delivery, result, durationMs: clock.now().getTime() - started.getTime() };
  }

  async #finish(webhookId: Uuid, attempts: readonly Attempt[]): Promise<Date | null> {
    const now = this.#deps.clock.now();
    const webhook = await this.#deps.webhooks().findForUpdate(webhookId);
    if (webhook === null) return null;
    const deliveries = this.#deps.deliveries();
    for (const attempt of attempts) await deliveries.update(afterwards(attempt, now));
    const anyArrived = attempts.some(({ result }) => arrived(result));
    // A test that fails says something to whoever sent it, and nothing about the days before.
    const anyFailed = attempts.some(
      ({ delivery, result }) => delivery.topic !== WEBHOOK_TEST_TOPIC && !arrived(result),
    );
    const failingSince = anyArrived ? null : (webhook.failingSince ?? (anyFailed ? now : null));
    const givesUp =
      webhook.disabledReason === null &&
      // Nobody in the store can put an app's address right, so none of them is told of it.
      webhook.appInstallationId === null &&
      anyFailed &&
      failingSince !== null &&
      failsForTooLong(failingSince, now);
    const after: WebhookRecord = {
      ...webhook,
      failingSince,
      lastDeliveredAt: anyArrived ? now : webhook.lastDeliveredAt,
      disabledReason: givesUp ? 'failing' : webhook.disabledReason,
      sendingUntil: null,
    };
    await this.#deps.webhooks().update(after);
    if (after.disabledReason !== null) {
      await deliveries.cancelQueued(webhookId);
      if (givesUp) await this.#deps.gaveUp(after);
      return null;
    }
    return deliveries.nextDue(webhookId);
  }
}

function arrived(result: SendResult): boolean {
  return 'status' in result && result.status >= 200 && result.status < 300;
}

/** The delivery after an attempt. */
function afterwards({ delivery, result, durationMs }: Attempt, now: Date): DeliveryRecord {
  const attempts = delivery.attempts + 1;
  const done = {
    ...delivery,
    attempts,
    responseStatus: 'status' in result ? result.status : null,
    failure: arrived(result) ? null : 'status' in result ? ('status' as const) : result.failure,
    durationMs,
    lastAttemptAt: now,
  };
  if (arrived(result)) return { ...done, status: 'delivered', nextAttemptAt: null };
  const next = nextAttemptAt({ ...delivery, attempts }, now);
  return { ...done, status: next === null ? 'failed' : 'queued', nextAttemptAt: next };
}

/**
 * Asks again for what should have been sent a while ago: a queue that was lost, or a worker that
 * died, delays deliveries and loses none. In the open unit of work.
 */
export class ResumeDeliveries {
  readonly #deps: Pick<SendingDependencies, 'clock' | 'deliveries' | 'requestSending'>;

  constructor(deps: Pick<SendingDependencies, 'clock' | 'deliveries' | 'requestSending'>) {
    this.#deps = deps;
  }

  async execute(): Promise<number> {
    const before = new Date(this.#deps.clock.now().getTime() - 2 * LEASE_MS);
    const webhooks = await this.#deps.deliveries().overdue(before);
    for (const id of webhooks) await this.#deps.requestSending(id);
    return webhooks.length;
  }
}
