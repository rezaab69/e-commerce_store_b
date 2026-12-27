import {
  type FactoryProvider,
  Inject,
  Injectable,
  Module,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import type { Clock, IdGenerator, Uuid } from '@sb/core';
import { Queue } from 'bullmq';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import { copyingPersonalData } from '../../runtime/database/personal-data-lock.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import type { EmailProvider } from '../../runtime/email/email.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import type { SecretBox } from '../../runtime/security/key-management.ts';
import {
  API_ENV,
  CLOCK,
  EMAIL_PROVIDER,
  ID_GENERATOR,
  LOGGER,
  SECRET_BOX,
} from '../../runtime/tokens.ts';
import { BillingModule, EntitlementsService } from '../billing/index.ts';
import { AbandonedCarts, CartWorkerModule } from '../cart/index.ts';
import { CheckoutWorkerModule, DraftInvoices } from '../checkout/index.ts';
import { ContactMessages, ContentWorkerModule } from '../content/index.ts';
import {
  CustomersModule,
  CustomersWorkerModule,
  MarketingAudience,
  PersonalData,
  SignInCodes,
} from '../customers/index.ts';
import { DiscountRedemptions, DiscountsWorkerModule } from '../discounts/index.ts';
import { DomainDirectory, DomainsModule } from '../domains/index.ts';
import { IdentityModule } from '../identity/index.ts';
import {
  MediaAccess,
  MediaModule,
  type MediaReferenceCounter,
  MediaReferenceRegistry,
  MediaWorkerModule,
} from '../media/index.ts';
import { InventoryWorkerModule, LowStock } from '../inventory/index.ts';
import { OrderLookups, OrderNotices, OrdersWorkerModule } from '../orders/index.ts';
import { Reviews, ReviewsWorkerModule } from '../reviews/index.ts';
import {
  GetCheckoutSettings,
  GetReviewSettings,
  StoreDirectory,
  StoreSender,
  StoreStaff,
  TenancyModule,
  TenancyWorkerModule,
} from '../tenancy/index.ts';
import { ShownThemes, ThemesModule, ThemesWorkerModule } from '../themes/index.ts';
import { AnnounceDrafts } from './application/announcing-drafts.ts';
import { AnnounceContact, AnnounceLowStock, AnnounceOrders } from './application/announcing.ts';
import { DeliverEmails } from './application/delivering.ts';
import { ManageNotifications } from './application/managing.ts';
import type { NotificationDependencies } from './application/ports.ts';
import { InviteReviews } from './application/inviting-reviews.ts';
import { RecoverCheckouts } from './application/recovering.ts';
import { LookAtSenderDomain, SenderDomains } from './application/sender-domains.ts';
import { EmailMetrics } from './infrastructure/email-measures.ts';
import { emailPersonalData } from './infrastructure/email-personal-data.ts';
import { ImapMailbox } from './infrastructure/imap-mailbox.ts';
import { QueuedEmails, senderLooks } from './infrastructure/notification-jobs.ts';
import { emailLogOf, preferencesOf, templatesOf } from './infrastructure/postgres-notifications.ts';
import { senderDomainsOf } from './infrastructure/postgres-sender-domains.ts';
import { dnsTextRecords, keyVault, makeDkimKeys } from './infrastructure/sender-domain-adapters.ts';
import { storeSource } from './infrastructure/store-source.ts';
import { AbandonedCheckoutsSubscriber } from './interface/abandoned-checkouts.subscriber.ts';
import { ContactMessagesSubscriber } from './interface/contact-messages.subscriber.ts';
import { LowStockSubscriber } from './interface/low-stock.subscriber.ts';
import { ReviewRequestsSubscriber } from './interface/review-requests.subscriber.ts';
import { DraftOrdersSubscriber } from './interface/draft-orders.subscriber.ts';
import {
  EmailLogCleanupProcessor,
  EmailLogCleanupScheduleProcessor,
  NotificationProcessor,
  ReturnedEmailProcessor,
  SenderLookProcessor,
  SignInCodeEmailProcessor,
} from './interface/email-jobs.processor.ts';
import { NotificationsController } from './interface/notifications.controller.ts';
import { OrderEmailsSubscriber } from './interface/order-emails.subscriber.ts';
import { SenderAddressController } from './interface/sender-address.controller.ts';
import {
  NOTIFICATION_DEPENDENCIES,
  NOTIFICATIONS_QUEUE,
  NOTIFICATIONS_SCHEDULED_QUEUE,
} from './notifications.tokens.ts';

function queueProvider(token: symbol, name: 'email' | 'scheduled', connection: string) {
  return {
    provide: token,
    inject: [API_ENV],
    useFactory: (env: ApiEnv): Queue => new Queue(name, producerQueueOptions(env, connection)),
  };
}

@Injectable()
class EmailQueueCloser implements OnApplicationShutdown {
  readonly #queue: Queue;

  constructor(@Inject(NOTIFICATIONS_QUEUE) queue: Queue) {
    this.#queue = queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
  }
}

/** The logo of emails is media in use (MED-003). */
@Injectable()
class EmailLogo implements OnModuleInit, MediaReferenceCounter {
  readonly #sender: StoreSender;
  readonly #registry: MediaReferenceRegistry;

  constructor(
    @Inject(StoreSender) sender: StoreSender,
    @Inject(MediaReferenceRegistry) registry: MediaReferenceRegistry,
  ) {
    this.#sender = sender;
    this.#registry = registry;
  }

  onModuleInit(): void {
    this.#registry.register(this);
  }

  async usesOf(mediaId: Uuid): Promise<number> {
    return (await this.#sender.current()).logoId === mediaId ? 1 : 0;
  }

  async release(mediaId: Uuid): Promise<void> {
    if ((await this.usesOf(mediaId)) > 0) await this.#sender.removeLogo();
  }
}

/** What both processes build the same way. */
const sharedProviders: FactoryProvider[] = [
  {
    provide: NOTIFICATION_DEPENDENCIES,
    inject: [
      API_ENV,
      CLOCK,
      ID_GENERATOR,
      UnitOfWork,
      NOTIFICATIONS_QUEUE,
      StoreDirectory,
      DomainDirectory,
      ShownThemes,
      MediaAccess,
      StoreSender,
      StoreStaff,
    ],
    useFactory: (
      env: ApiEnv,
      clock: Clock,
      ids: IdGenerator,
      units: UnitOfWork,
      queue: Queue,
      stores: StoreDirectory,
      domains: DomainDirectory,
      themes: ShownThemes,
      media: MediaAccess,
      sender: StoreSender,
      staff: StoreStaff,
    ): NotificationDependencies => ({
      clock,
      ids,
      copying: copyingPersonalData(units),
      emails: emailLogOf(units),
      preferences: preferencesOf(units),
      templates: templatesOf(units),
      requests: new QueuedEmails(queue, units),
      stores: storeSource({
        stores,
        domains,
        themes,
        media,
        sender,
        staff,
        storefrontUrl: env.STOREFRONT_URL,
      }),
    }),
  },
  {
    provide: ManageNotifications,
    inject: [NOTIFICATION_DEPENDENCIES],
    useFactory: (deps: NotificationDependencies) => new ManageNotifications(deps),
  },
];

/** The notifications module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [
    CustomersModule,
    IdentityModule,
    TenancyModule,
    DomainsModule,
    ThemesModule,
    MediaModule,
  ],
  controllers: [NotificationsController, SenderAddressController],
  providers: [
    {
      provide: SenderDomains,
      inject: [API_ENV, CLOCK, ID_GENERATOR, UnitOfWork, NOTIFICATIONS_QUEUE, SECRET_BOX],
      useFactory: (
        env: ApiEnv,
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        queue: Queue,
        box: SecretBox,
      ) =>
        new SenderDomains({
          clock,
          ids,
          senders: senderDomainsOf(units),
          vault: keyVault(box),
          makeKeys: makeDkimKeys,
          requestLook: senderLooks(queue, units, clock),
          platformDomains: [env.PLATFORM_DOMAIN, env.STORES_DOMAIN],
        }),
    },
    queueProvider(NOTIFICATIONS_QUEUE, 'email', 'sb-api-notifications'),
    EmailQueueCloser,
    EmailLogo,
    ...sharedProviders,
  ],
})
export class NotificationsModule {
  constructor(@Inject(PersonalData) data: PersonalData, @Inject(UnitOfWork) units: UnitOfWork) {
    data.register('emails', emailPersonalData(units));
  }
}

@Injectable()
class ScheduledQueueCloser implements OnApplicationShutdown {
  readonly #queue: Queue;

  constructor(@Inject(NOTIFICATIONS_SCHEDULED_QUEUE) queue: Queue) {
    this.#queue = queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
  }
}

/** The notifications module of the worker: it writes and sends the emails, and reads what returns. */
@Module({
  imports: [
    TenancyWorkerModule,
    DomainsModule,
    ThemesWorkerModule,
    MediaWorkerModule,
    OrdersWorkerModule,
    CustomersWorkerModule,
    ContentWorkerModule,
    BillingModule,
    CartWorkerModule,
    CheckoutWorkerModule,
    DiscountsWorkerModule,
    InventoryWorkerModule,
    ReviewsWorkerModule,
  ],
  providers: [
    queueProvider(NOTIFICATIONS_QUEUE, 'email', 'sb-worker-notifications'),
    EmailQueueCloser,
    queueProvider(NOTIFICATIONS_SCHEDULED_QUEUE, 'scheduled', 'sb-worker-notifications-cleanup'),
    ScheduledQueueCloser,
    ...sharedProviders,
    {
      provide: RecoverCheckouts,
      inject: [
        NOTIFICATION_DEPENDENCIES,
        AbandonedCarts,
        MarketingAudience,
        OrderLookups,
        DiscountRedemptions,
        GetCheckoutSettings,
        EntitlementsService,
      ],
      useFactory: (
        deps: NotificationDependencies,
        carts: AbandonedCarts,
        audience: MarketingAudience,
        orders: OrderLookups,
        discounts: DiscountRedemptions,
        settings: GetCheckoutSettings,
        entitlements: EntitlementsService,
      ) =>
        new RecoverCheckouts({
          ...deps,
          carts,
          audience,
          orders,
          discounts,
          settings: async () => (await settings.execute()).recovery,
          isEntitled: (storeId) => entitlements.has(storeId, 'checkout.abandoned_recovery'),
        }),
    },
    {
      provide: InviteReviews,
      inject: [
        NOTIFICATION_DEPENDENCIES,
        OrderNotices,
        Reviews,
        MarketingAudience,
        GetReviewSettings,
      ],
      useFactory: (
        deps: NotificationDependencies,
        orders: OrderNotices,
        reviews: Reviews,
        audience: MarketingAudience,
        settings: GetReviewSettings,
      ) =>
        new InviteReviews({
          ...deps,
          orders,
          reviews,
          audience,
          isOn: async () => (await settings.execute()).requestEmails,
        }),
    },
    {
      provide: ReviewRequestsSubscriber,
      inject: [InviteReviews, UnitOfWork],
      useFactory: (invite: InviteReviews, units: UnitOfWork) =>
        new ReviewRequestsSubscriber(invite, units),
    },
    {
      provide: LowStockSubscriber,
      inject: [NOTIFICATION_DEPENDENCIES, UnitOfWork],
      useFactory: (deps: NotificationDependencies, units: UnitOfWork) =>
        new LowStockSubscriber(new AnnounceLowStock(deps), units),
    },
    {
      provide: AbandonedCheckoutsSubscriber,
      inject: [RecoverCheckouts, UnitOfWork],
      useFactory: (recover: RecoverCheckouts, units: UnitOfWork) =>
        new AbandonedCheckoutsSubscriber(recover, units),
    },
    {
      provide: DeliverEmails,
      inject: [
        API_ENV,
        NOTIFICATION_DEPENDENCIES,
        EMAIL_PROVIDER,
        OrderNotices,
        SignInCodes,
        ContactMessages,
        RecoverCheckouts,
        DraftInvoices,
        InviteReviews,
        LowStock,
        UnitOfWork,
        SECRET_BOX,
        EmailMetrics,
      ],
      useFactory: (
        env: ApiEnv,
        deps: NotificationDependencies,
        provider: EmailProvider,
        orders: OrderNotices,
        codes: SignInCodes,
        messages: ContactMessages,
        recovery: RecoverCheckouts,
        drafts: DraftInvoices,
        invitations: InviteReviews,
        stock: LowStock,
        units: UnitOfWork,
        box: SecretBox,
        measures: EmailMetrics,
      ) =>
        new DeliverEmails({
          senders: senderDomainsOf(units),
          vault: keyVault(box),
          measures,
          ...deps,
          provider,
          orders,
          codes,
          messages,
          recovery,
          drafts,
          invitations,
          stock,
          adminUrl: env.ADMIN_URL,
        }),
    },
    {
      provide: OrderEmailsSubscriber,
      inject: [NOTIFICATION_DEPENDENCIES, OrderNotices, UnitOfWork],
      useFactory: (deps: NotificationDependencies, orders: OrderNotices, units: UnitOfWork) =>
        new OrderEmailsSubscriber(new AnnounceOrders(deps), orders, units, deps.copying),
    },
    {
      provide: DraftOrdersSubscriber,
      inject: [NOTIFICATION_DEPENDENCIES, DraftInvoices],
      useFactory: (deps: NotificationDependencies, drafts: DraftInvoices) =>
        new DraftOrdersSubscriber(new AnnounceDrafts(deps, drafts)),
    },
    {
      provide: ContactMessagesSubscriber,
      inject: [NOTIFICATION_DEPENDENCIES, UnitOfWork],
      useFactory: (deps: NotificationDependencies, units: UnitOfWork) =>
        new ContactMessagesSubscriber(new AnnounceContact(deps), units),
    },
    ...[NotificationProcessor, SignInCodeEmailProcessor].map((Processor) => ({
      provide: Processor,
      inject: [DeliverEmails, UnitOfWork, CLOCK],
      useFactory: (deliver: DeliverEmails, units: UnitOfWork, clock: Clock) =>
        new Processor(deliver, units, clock),
    })),
    {
      provide: ReturnedEmailProcessor,
      inject: [API_ENV, UnitOfWork, CLOCK, LOGGER, EmailMetrics, MarketingAudience],
      useFactory: (
        env: ApiEnv,
        units: UnitOfWork,
        clock: Clock,
        logger: Logger,
        measures: EmailMetrics,
        audience: MarketingAudience,
      ) =>
        new ReturnedEmailProcessor(
          env.BOUNCE_MAILBOX_URL === undefined ? null : new ImapMailbox(env.BOUNCE_MAILBOX_URL),
          emailLogOf(units),
          units,
          clock,
          logger,
          measures,
          (email) => audience.complained(email),
        ),
    },
    {
      provide: EmailLogCleanupProcessor,
      inject: [ManageNotifications, ContactMessages, LookAtSenderDomain, UnitOfWork],
      useFactory: (
        notifications: ManageNotifications,
        messages: ContactMessages,
        look: LookAtSenderDomain,
        units: UnitOfWork,
      ) => new EmailLogCleanupProcessor(notifications, messages, look, units),
    },
    { provide: EmailMetrics, useFactory: () => new EmailMetrics() },
    {
      provide: LookAtSenderDomain,
      inject: [CLOCK, UnitOfWork],
      useFactory: (clock: Clock, units: UnitOfWork) =>
        new LookAtSenderDomain({
          clock,
          senders: senderDomainsOf(units),
          records: dnsTextRecords(),
        }),
    },
    {
      provide: SenderLookProcessor,
      inject: [LookAtSenderDomain, UnitOfWork],
      useFactory: (look: LookAtSenderDomain, units: UnitOfWork) =>
        new SenderLookProcessor(look, units),
    },
    {
      provide: EmailLogCleanupScheduleProcessor,
      inject: [StoreDirectory, NOTIFICATIONS_SCHEDULED_QUEUE, CLOCK],
      useFactory: (stores: StoreDirectory, queue: Queue, clock: Clock) =>
        new EmailLogCleanupScheduleProcessor(stores, queue, clock),
    },
  ],
  exports: [
    AbandonedCheckoutsSubscriber,
    ContactMessagesSubscriber,
    DraftOrdersSubscriber,
    EmailLogCleanupProcessor,
    EmailLogCleanupScheduleProcessor,
    LowStockSubscriber,
    NotificationProcessor,
    OrderEmailsSubscriber,
    ReturnedEmailProcessor,
    ReviewRequestsSubscriber,
    SenderLookProcessor,
    SignInCodeEmailProcessor,
  ],
})
export class NotificationsWorkerModule {}
