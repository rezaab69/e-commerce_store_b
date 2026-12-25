import { type DynamicModule, Module } from '@nestjs/common';
import type { ErrorReporter } from '@sb/telemetry';
import type { Logger } from 'pino';

import type { ApiEnv } from './env.ts';
import {
  BulkCleanupProcessor,
  BulkCleanupScheduleProcessor,
  BulkRunProcessor,
  BulkWorkerModule,
} from './modules/bulk/index.ts';
import {
  CartCleanupProcessor,
  CartCleanupScheduleProcessor,
  CartWorkerModule,
} from './modules/cart/index.ts';
import {
  CustomersWorkerModule,
  SignInCleanupProcessor,
  SignInCleanupScheduleProcessor,
} from './modules/customers/index.ts';
import { CatalogWorkerModule, CollectionMembershipSubscriber } from './modules/catalog/index.ts';
import {
  AccountEmailProcessor,
  CredentialCleanupProcessor,
  IdentityWorkerModule,
} from './modules/identity/index.ts';
import {
  MediaCleanupProcessor,
  MediaCleanupScheduleProcessor,
  MediaInspectionProcessor,
  MediaWorkerModule,
} from './modules/media/index.ts';
import {
  CheckoutSweepProcessor,
  CheckoutSweepScheduleProcessor,
  CheckoutWorkerModule,
  PaymentOutcomeSubscriber,
  SettleCheckoutProcessor,
} from './modules/checkout/index.ts';
import {
  ClosedStoreDomainsSubscriber,
  DomainChecksProcessor,
  DomainsWorkerModule,
} from './modules/domains/index.ts';
import { InventoryWorkerModule } from './modules/inventory/index.ts';
import {
  EmailLogCleanupProcessor,
  EmailLogCleanupScheduleProcessor,
  NotificationProcessor,
  NotificationsWorkerModule,
  ContactMessagesSubscriber,
  OrderEmailsSubscriber,
  ReturnedEmailProcessor,
  SignInCodeEmailProcessor,
} from './modules/notifications/index.ts';
import {
  CustomerTotalsSubscriber,
  MakeRefundProcessor,
  OrdersWorkerModule,
  RefundRequestSubscriber,
} from './modules/orders/index.ts';
import {
  PaymentCheckProcessor,
  PaymentNightlyProcessor,
  PaymentNightlyScheduleProcessor,
  PaymentNotificationProcessor,
  PaymentsWorkerModule,
} from './modules/payments/index.ts';
import {
  ProductIndexSubscriber,
  SearchCheckProcessor,
  SearchConsistencyScheduleProcessor,
  SearchReindexAllProcessor,
  SearchReindexBuildProcessor,
  SearchReindexStoreProcessor,
  SearchSyncProcessor,
  SearchWorkerModule,
} from './modules/search/index.ts';
import {
  CacheInvalidationProcessor,
  CacheInvalidationSubscriber,
  StorefrontWorkerModule,
} from './modules/storefront/index.ts';
import { InvitationEmailProcessor, TenancyWorkerModule } from './modules/tenancy/index.ts';
import { DatabaseModule } from './runtime/database/database.module.ts';
import { EmailModule } from './runtime/email/email.module.ts';
import { PostgresDeliveryStore } from './runtime/events/delivery-store.ts';
import { EventDeliveryProcessor } from './runtime/events/event-delivery.processor.ts';
import { OutboxRelay } from './runtime/events/outbox-relay.ts';
import { IdempotencyCleanupProcessor } from './runtime/http/idempotency-cleanup.processor.ts';
import type { EventSubscriber } from './runtime/events/subscriber.ts';
import { type JobProcessor, WorkerHost } from './runtime/queue/worker-host.ts';
import { CacheModule } from './runtime/cache/cache.module.ts';
import { RuntimeModule } from './runtime/runtime.module.ts';
import { ValkeyModule } from './runtime/valkey/valkey.module.ts';
import { EVENT_SUBSCRIBERS, JOB_PROCESSORS } from './runtime/tokens.ts';
import { PartitionMaintenanceProcessor } from './system/partition-maintenance.ts';
import { PaymentIntegrityProcessor } from './system/payment-integrity.ts';
import { SystemWorkerModule } from './system/system.module.ts';

/**
 * The root module of the worker process: no HTTP server; job processors, the outbox relay, and
 * the system jobs.
 */
@Module({})
export class WorkerModule {
  static forRoot(env: ApiEnv, logger: Logger, errors?: ErrorReporter): DynamicModule {
    return {
      module: WorkerModule,
      imports: [
        RuntimeModule.forRoot(env, logger, errors),
        DatabaseModule,
        // The search index's reindex flag (P2-WP5).
        ValkeyModule,
        // Entitlements of imported products follow invalidations (P2-WP7).
        CacheModule,
        EmailModule,
        IdentityWorkerModule,
        TenancyWorkerModule,
        // The DNS records and certificates of stores' own domains (P5-WP7).
        DomainsWorkerModule,
        MediaWorkerModule,
        CatalogWorkerModule,
        InventoryWorkerModule,
        SearchWorkerModule,
        // The storefront's cache invalidation (P3-WP9).
        StorefrontWorkerModule,
        BulkWorkerModule,
        // The nightly cleanup of carts (P4-WP2).
        CartWorkerModule,
        // The nightly deletion of shoppers' sign-in codes and sessions (P4-WP3).
        CustomersWorkerModule,
        // Payments whose shopper has not come back, and notifications of providers (P4-WP6).
        PaymentsWorkerModule,
        // Refunds on their way (P4-WP9), and what customers' orders add up to (P4-WP8).
        OrdersWorkerModule,
        // Payments that become orders, and carts whose payment is over (P4-WP7).
        CheckoutWorkerModule,
        // The emails to shoppers and staff, and what comes back (P4-WP10).
        NotificationsWorkerModule,
        SystemWorkerModule,
      ],
      providers: [
        {
          // The event subscribers of the modules (system architecture §10.1).
          provide: EVENT_SUBSCRIBERS,
          inject: [
            CollectionMembershipSubscriber,
            ProductIndexSubscriber,
            CacheInvalidationSubscriber,
            PaymentOutcomeSubscriber,
            CustomerTotalsSubscriber,
            RefundRequestSubscriber,
            OrderEmailsSubscriber,
            ContactMessagesSubscriber,
            ClosedStoreDomainsSubscriber,
          ],
          useFactory: (...subscribers: EventSubscriber[]): readonly EventSubscriber[] =>
            subscribers,
        },
        PostgresDeliveryStore,
        EventDeliveryProcessor,
        OutboxRelay,
        IdempotencyCleanupProcessor,
        {
          provide: JOB_PROCESSORS,
          inject: [
            AccountEmailProcessor,
            CredentialCleanupProcessor,
            IdempotencyCleanupProcessor,
            DomainChecksProcessor,
            InvitationEmailProcessor,
            MediaInspectionProcessor,
            MediaCleanupProcessor,
            MediaCleanupScheduleProcessor,
            SearchSyncProcessor,
            SearchReindexStoreProcessor,
            SearchReindexAllProcessor,
            SearchReindexBuildProcessor,
            SearchCheckProcessor,
            SearchConsistencyScheduleProcessor,
            BulkRunProcessor,
            BulkCleanupProcessor,
            BulkCleanupScheduleProcessor,
            CacheInvalidationProcessor,
            CartCleanupProcessor,
            CartCleanupScheduleProcessor,
            SignInCodeEmailProcessor,
            SignInCleanupProcessor,
            SignInCleanupScheduleProcessor,
            PaymentCheckProcessor,
            PaymentNotificationProcessor,
            PaymentNightlyProcessor,
            PaymentNightlyScheduleProcessor,
            SettleCheckoutProcessor,
            CheckoutSweepProcessor,
            CheckoutSweepScheduleProcessor,
            MakeRefundProcessor,
            NotificationProcessor,
            ReturnedEmailProcessor,
            EmailLogCleanupProcessor,
            EmailLogCleanupScheduleProcessor,
            EventDeliveryProcessor,
            PartitionMaintenanceProcessor,
            PaymentIntegrityProcessor,
          ],
          useFactory: (...processors: JobProcessor[]): JobProcessor[] => processors,
        },
        WorkerHost,
      ],
    };
  }
}
