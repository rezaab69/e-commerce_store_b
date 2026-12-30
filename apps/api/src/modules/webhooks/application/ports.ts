// What the webhooks module stores and asks of others (P8-WP2; API-005).
import type { Permission, WEBHOOK_DELIVERY_STATUSES, WEBHOOK_FAILURES } from '@sb/contracts';
import type { AppError, Clock, IdGenerator, Result, Uuid } from '@sb/core';

export type Outcome<T> = Promise<Result<T, AppError>>;

type DeliveryStatus = (typeof WEBHOOK_DELIVERY_STATUSES)[number];
type DeliveryFailure = (typeof WEBHOOK_FAILURES)[number];

/** A secret as the database keeps it. */
interface Sealed {
  readonly ciphertext: Buffer;
  readonly keyId: string;
}

export interface WebhookRecord {
  readonly id: Uuid;
  readonly name: string;
  readonly url: string;
  readonly topics: readonly string[];
  /**
   * The app it belongs to, when it is not the merchant's own: its address, topics and secrets are the
   * app's, asked for each time (`AppAddresses`).
   */
  readonly appInstallationId: Uuid | null;
  /** Null exactly for an app's. */
  readonly secret: Sealed | null;
  /** The secret before the last rotation, and until when it signs too. */
  readonly previousSecret: (Sealed & { readonly until: Date }) | null;
  /** Null while it is on. */
  readonly disabledReason: 'switched_off' | 'failing' | null;
  readonly failingSince: Date | null;
  readonly lastDeliveredAt: Date | null;
  readonly sendingUntil: Date | null;
  readonly createdBy: Uuid;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface DeliveryRecord {
  readonly id: Uuid;
  readonly webhookId: Uuid;
  readonly eventId: Uuid;
  readonly topic: string;
  readonly payload: string;
  readonly status: DeliveryStatus;
  readonly attempts: number;
  readonly responseStatus: number | null;
  readonly failure: DeliveryFailure | null;
  readonly durationMs: number | null;
  readonly replayOf: Uuid | null;
  readonly createdAt: Date;
  readonly lastAttemptAt: Date | null;
  /** Set exactly while the delivery is queued. */
  readonly nextAttemptAt: Date | null;
}

export interface DeliveryQuery {
  readonly after: { readonly at: Date; readonly id: Uuid } | null;
  readonly limit: number;
  readonly status?: DeliveryStatus | undefined;
}

export interface AppWebhook {
  readonly id: Uuid;
  readonly appInstallationId: Uuid;
}

/** The webhooks of the open unit's store. */
export interface WebhookRepository {
  /** Holds back others who add webhooks to the store until the unit ends, so that they are counted. */
  lock(): Promise<void>;
  /** The merchant's own, oldest first. */
  list(): Promise<readonly WebhookRecord[]>;
  /** Those of apps. */
  ofApps(): Promise<readonly AppWebhook[]>;
  find(id: Uuid): Promise<WebhookRecord | null>;
  /** As `find`, and nobody else changes it until the unit ends. */
  findForUpdate(id: Uuid): Promise<WebhookRecord | null>;
  /** Those that are on and want the topic. */
  listening(topic: string): Promise<readonly Uuid[]>;
  insert(webhook: WebhookRecord): Promise<void>;
  update(webhook: WebhookRecord): Promise<void>;
  /** With its deliveries. */
  delete(id: Uuid): Promise<void>;
}

export interface DeliveryRepository {
  insert(deliveries: readonly DeliveryRecord[]): Promise<void>;
  /** What an attempt changed; one whose webhook was deleted meanwhile stays gone. */
  update(delivery: DeliveryRecord): Promise<void>;
  find(webhookId: Uuid, id: Uuid): Promise<DeliveryRecord | null>;
  /** Newest first. */
  list(webhookId: Uuid, query: DeliveryQuery): Promise<readonly DeliveryRecord[]>;
  /** Those to send now, oldest first. */
  due(webhookId: Uuid, now: Date, limit: number): Promise<readonly DeliveryRecord[]>;
  /** When the next one is to be sent. */
  nextDue(webhookId: Uuid): Promise<Date | null>;
  /** The webhooks of the store with a delivery that was due before `before`. */
  overdue(before: Date): Promise<readonly Uuid[]>;
  cancelQueued(webhookId: Uuid): Promise<void>;
}

/** What the apps module knows of the apps that hear of events, in the open unit of work. */
export interface AppAddresses {
  of(installationIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, AppAddress>>;
  secretsOf(installationId: Uuid): Promise<readonly string[]>;
  installedBy(installationId: Uuid): Promise<Uuid | null>;
  /** Those of `installationIds` that were uninstalled before `before`. */
  over(installationIds: readonly Uuid[], before: Date): Promise<ReadonlySet<Uuid>>;
}

export interface AppAddress {
  readonly kind: 'custom' | 'partner';
  readonly name: string;
  readonly url: string;
  /** Those whose data it may read; none once it is uninstalled. */
  readonly topics: readonly string[];
}

export interface SecretVault {
  seal(webhookId: Uuid, secret: string): Promise<Sealed>;
  open(storeId: Uuid, webhookId: Uuid, sealed: Sealed): Promise<string>;
}

/** Asks the worker to send what is due to a webhook, at `at` or as soon as the unit has committed. */
export type RequestSending = (webhookId: Uuid, at?: Date) => Promise<void>;

/** The person who changes a webhook. */
export interface WebhookManager {
  readonly userId: Uuid;
  readonly permissions: ReadonlySet<Permission>;
}

export interface WebhookDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** The repositories of the open unit's store. */
  readonly webhooks: () => WebhookRepository;
  readonly deliveries: () => DeliveryRepository;
  readonly vault: SecretVault;
  readonly requestSending: RequestSending;
}

export interface ManagingDependencies extends WebhookDependencies {
  readonly createSecret: () => string;
  /** Whether an address may be asked for, as far as it shows without a look at DNS. */
  readonly isAllowedUrl: (url: string) => boolean;
  /** `plan_limit_exceeded` when the store's plan has no `api.access`. */
  readonly assertIncluded: (storeId: Uuid) => Outcome<void>;
}

/** What came of one request to an address. */
export type SendResult =
  { readonly status: number } | { readonly failure: Exclude<DeliveryFailure, 'status'> };

export interface SendingDependencies extends WebhookDependencies {
  readonly apps: AppAddresses;
  /** One request, which never throws: whatever goes wrong is a result. */
  readonly send: (
    url: string,
    body: string,
    headers: Readonly<Record<string, string>>,
  ) => Promise<SendResult>;
  /** Tells the store that a webhook was switched off because it only fails. */
  readonly gaveUp: (webhook: WebhookRecord) => Promise<void>;
}
