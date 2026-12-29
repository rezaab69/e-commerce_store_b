import { type DynamicModule, Module } from '@nestjs/common';
import type { ErrorReporter } from '@sb/telemetry';
import type { Logger } from 'pino';

import type { ApiEnv } from './env.ts';
import {
  AnalyticsWorkerModule,
  CONSENT_CLEANUP_SCHEDULE,
  ConsentCleanupProcessor,
  COUNT_VISITS_SCHEDULE,
  CountVisitsProcessor,
  PurchasesSubscriber,
} from './modules/analytics/index.ts';
import {
  BillingCycleProcessor,
  BillingPaymentsProcessor,
  BillingWorkerModule,
} from './modules/billing/index.ts';
import {
  BulkCleanupProcessor,
  BulkCleanupScheduleProcessor,
  BulkRunProcessor,
  BulkWorkerModule,
} from './modules/bulk/index.ts';
import {
  ABANDONED_CHECKOUTS_SCHEDULE,
  AbandonedCheckoutsProcessor,
  CartCleanupProcessor,
  CartCleanupScheduleProcessor,
  CartWorkerModule,
} from './modules/cart/index.ts';
import {
  CustomersWorkerModule,
  SEGMENT_COUNTS_SCHEDULE,
  SegmentCountsProcessor,
  SignInCleanupProcessor,
  SignInCleanupScheduleProcessor,
} from './modules/customers/index.ts';
import {
  CatalogWorkerModule,
  CollectionMembershipSubscriber,
  PUBLISH_PRODUCTS_SCHEDULE,
  PublishProductsProcessor,
} from './modules/catalog/index.ts';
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
import {
  InventoryWorkerModule,
  LOW_STOCK_SCHEDULE,
  LowStockProcessor,
} from './modules/inventory/index.ts';
import {
  AbandonedCheckoutsSubscriber,
  EmailLogCleanupProcessor,
  EmailLogCleanupScheduleProcessor,
  NotificationProcessor,
  NotificationsWorkerModule,
  ContactMessagesSubscriber,
  DraftOrdersSubscriber,
  LowStockSubscriber,
  OrderEmailsSubscriber,
  ReturnedEmailProcessor,
  ReviewRequestsSubscriber,
  SenderLookProcessor,
  SignInCodeEmailProcessor,
} from './modules/notifications/index.ts';
import {
  ActOnPaymentProcessor,
  CustomerTotalsSubscriber,
  HELD_PAYMENTS_SCHEDULE,
  MakeRefundProcessor,
  OrdersWorkerModule,
  DisputeNewsSubscriber,
  PaymentActionSubscriber,
  RefundRequestSubscriber,
  ReviewHeldPaymentsProcessor,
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
  PRODUCT_FEEDS_SCHEDULE,
  ProductFeedsProcessor,
  StorefrontWorkerModule,
} from './modules/storefront/index.ts';
import {
  RequestReviewsProcessor,
  REVIEW_REQUESTS_SCHEDULE,
  ReviewsWorkerModule,
} from './modules/reviews/index.ts';
import {
  InvitationEmailProcessor,
  StoreNoticeProcessor,
  StoreNoticeSubscriber,
  SubscriptionStatusSubscriber,
  TenancyWorkerModule,
} from './modules/tenancy/index.ts';
import {
  AppWebhooksSubscriber,
  RESUME_WEBHOOKS_SCHEDULE,
  ResumeWebhooksProcessor,
  SendWebhookProcessor,
  WebhooksWorkerModule,
  WebhookTopicsSubscriber,
} from './modules/webhooks/index.ts';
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
import { OnboardingEmailProcessor, OnboardingRoundProcessor } from './system/onboarding.ts';
import { ReviewDecisionProcessor } from './system/review-emails.ts';
import { WaitlistInvitationProcessor } from './system/waitlist-emails.ts';
import { PartitionMaintenanceProcessor } from './system/partition-maintenance.ts';
import { PaymentIntegrityProcessor } from './system/payment-integrity.ts';
import { PlatformMetricsProcessor } from './system/platform-metrics.ts';
import { RetentionProcessor } from './system/retention.ts';
import { TrustSignalsProcessor } from './system/trust-signals.ts';
import { StoreDeletionProcessor } from './system/store-deletion.ts';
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
        BillingWorkerModule,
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
        // Asking shoppers for reviews (P6-WP8).
        ReviewsWorkerModule,
        // The emails to shoppers and staff, and what comes back (P4-WP10).
        NotificationsWorkerModule,
        // Purchases at the end of visits, and the hourly count (P6-WP4).
        AnalyticsWorkerModule,
        // Events for the programs of merchants (P8-WP2).
        WebhooksWorkerModule,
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
            DisputeNewsSubscriber,
            PaymentActionSubscriber,
            OrderEmailsSubscriber,
            ContactMessagesSubscriber,
            DraftOrdersSubscriber,
            ReviewRequestsSubscriber,
            LowStockSubscriber,
            AbandonedCheckoutsSubscriber,
            PurchasesSubscriber,
            ClosedStoreDomainsSubscriber,
            SubscriptionStatusSubscriber,
            StoreNoticeSubscriber,
            WebhookTopicsSubscriber,
            AppWebhooksSubscriber,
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
            BillingCycleProcessor,
            BillingPaymentsProcessor,
            InvitationEmailProcessor,
            StoreNoticeProcessor,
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
            AbandonedCheckoutsProcessor,
            ABANDONED_CHECKOUTS_SCHEDULE,
            SignInCodeEmailProcessor,
            SignInCleanupProcessor,
            SignInCleanupScheduleProcessor,
            SegmentCountsProcessor,
            SEGMENT_COUNTS_SCHEDULE,
            CountVisitsProcessor,
            COUNT_VISITS_SCHEDULE,
            ConsentCleanupProcessor,
            CONSENT_CLEANUP_SCHEDULE,
            ProductFeedsProcessor,
            PRODUCT_FEEDS_SCHEDULE,
            PaymentCheckProcessor,
            PaymentNotificationProcessor,
            PaymentNightlyProcessor,
            PaymentNightlyScheduleProcessor,
            SettleCheckoutProcessor,
            CheckoutSweepProcessor,
            CheckoutSweepScheduleProcessor,
            MakeRefundProcessor,
            ActOnPaymentProcessor,
            ReviewHeldPaymentsProcessor,
            HELD_PAYMENTS_SCHEDULE,
            NotificationProcessor,
            ReturnedEmailProcessor,
            SenderLookProcessor,
            EmailLogCleanupProcessor,
            EmailLogCleanupScheduleProcessor,
            EventDeliveryProcessor,
            PublishProductsProcessor,
            PUBLISH_PRODUCTS_SCHEDULE,
            LowStockProcessor,
            LOW_STOCK_SCHEDULE,
            RequestReviewsProcessor,
            REVIEW_REQUESTS_SCHEDULE,
            SendWebhookProcessor,
            ResumeWebhooksProcessor,
            RESUME_WEBHOOKS_SCHEDULE,
            PartitionMaintenanceProcessor,
            PaymentIntegrityProcessor,
            PlatformMetricsProcessor,
            OnboardingRoundProcessor,
            OnboardingEmailProcessor,
            RetentionProcessor,
            TrustSignalsProcessor,
            StoreDeletionProcessor,
            ReviewDecisionProcessor,
            WaitlistInvitationProcessor,
          ],
          useFactory: (...processors: JobProcessor[]): JobProcessor[] => processors,
        },
        WorkerHost,
      ],
    };
  }
}
