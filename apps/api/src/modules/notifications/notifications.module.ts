import {
  type FactoryProvider,
  Inject,
  Injectable,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';
import { Queue } from 'bullmq';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import type { EmailProvider } from '../../runtime/email/email.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import { API_ENV, CLOCK, EMAIL_PROVIDER, ID_GENERATOR, LOGGER } from '../../runtime/tokens.ts';
import { ContactMessages, ContentWorkerModule } from '../content/index.ts';
import { CustomersWorkerModule, SignInCodes } from '../customers/index.ts';
import { DomainDirectory, DomainsModule } from '../domains/index.ts';
import { IdentityModule } from '../identity/index.ts';
import { MediaAccess, MediaModule, MediaWorkerModule } from '../media/index.ts';
import { OrderNotices, OrdersWorkerModule } from '../orders/index.ts';
import {
  StoreDirectory,
  StoreSender,
  StoreStaff,
  TenancyModule,
  TenancyWorkerModule,
} from '../tenancy/index.ts';
import { ShownThemes, ThemesModule, ThemesWorkerModule } from '../themes/index.ts';
import { AnnounceContact, AnnounceOrders } from './application/announcing.ts';
import { DeliverEmails } from './application/delivering.ts';
import { ManageNotifications } from './application/managing.ts';
import type { NotificationDependencies } from './application/ports.ts';
import { ImapMailbox } from './infrastructure/imap-mailbox.ts';
import { QueuedEmails } from './infrastructure/notification-jobs.ts';
import { emailLogOf, preferencesOf } from './infrastructure/postgres-notifications.ts';
import { storeSource } from './infrastructure/store-source.ts';
import { ContactMessagesSubscriber } from './interface/contact-messages.subscriber.ts';
import {
  EmailLogCleanupProcessor,
  EmailLogCleanupScheduleProcessor,
  NotificationProcessor,
  ReturnedEmailProcessor,
  SignInCodeEmailProcessor,
} from './interface/email-jobs.processor.ts';
import { NotificationsController } from './interface/notifications.controller.ts';
import { OrderEmailsSubscriber } from './interface/order-emails.subscriber.ts';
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
      emails: emailLogOf(units),
      preferences: preferencesOf(units),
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
  imports: [IdentityModule, TenancyModule, DomainsModule, ThemesModule, MediaModule],
  controllers: [NotificationsController],
  providers: [
    queueProvider(NOTIFICATIONS_QUEUE, 'email', 'sb-api-notifications'),
    EmailQueueCloser,
    ...sharedProviders,
  ],
})
export class NotificationsModule {}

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
  ],
  providers: [
    queueProvider(NOTIFICATIONS_QUEUE, 'email', 'sb-worker-notifications'),
    EmailQueueCloser,
    queueProvider(NOTIFICATIONS_SCHEDULED_QUEUE, 'scheduled', 'sb-worker-notifications-cleanup'),
    ScheduledQueueCloser,
    ...sharedProviders,
    {
      provide: DeliverEmails,
      inject: [
        API_ENV,
        NOTIFICATION_DEPENDENCIES,
        EMAIL_PROVIDER,
        OrderNotices,
        SignInCodes,
        ContactMessages,
      ],
      useFactory: (
        env: ApiEnv,
        deps: NotificationDependencies,
        provider: EmailProvider,
        orders: OrderNotices,
        codes: SignInCodes,
        messages: ContactMessages,
      ) =>
        new DeliverEmails({
          ...deps,
          provider,
          orders,
          codes,
          messages,
          adminUrl: env.ADMIN_URL,
        }),
    },
    {
      provide: OrderEmailsSubscriber,
      inject: [NOTIFICATION_DEPENDENCIES, OrderNotices, UnitOfWork],
      useFactory: (deps: NotificationDependencies, orders: OrderNotices, units: UnitOfWork) =>
        new OrderEmailsSubscriber(new AnnounceOrders(deps), orders, units),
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
      inject: [API_ENV, UnitOfWork, CLOCK, LOGGER],
      useFactory: (env: ApiEnv, units: UnitOfWork, clock: Clock, logger: Logger) =>
        new ReturnedEmailProcessor(
          env.BOUNCE_MAILBOX_URL === undefined ? null : new ImapMailbox(env.BOUNCE_MAILBOX_URL),
          emailLogOf(units),
          units,
          clock,
          logger,
        ),
    },
    {
      provide: EmailLogCleanupProcessor,
      inject: [ManageNotifications, ContactMessages, UnitOfWork],
      useFactory: (
        notifications: ManageNotifications,
        messages: ContactMessages,
        units: UnitOfWork,
      ) => new EmailLogCleanupProcessor(notifications, messages, units),
    },
    {
      provide: EmailLogCleanupScheduleProcessor,
      inject: [StoreDirectory, NOTIFICATIONS_SCHEDULED_QUEUE, CLOCK],
      useFactory: (stores: StoreDirectory, queue: Queue, clock: Clock) =>
        new EmailLogCleanupScheduleProcessor(stores, queue, clock),
    },
  ],
  exports: [
    ContactMessagesSubscriber,
    EmailLogCleanupProcessor,
    EmailLogCleanupScheduleProcessor,
    NotificationProcessor,
    OrderEmailsSubscriber,
    ReturnedEmailProcessor,
    SignInCodeEmailProcessor,
  ],
})
export class NotificationsWorkerModule {}
