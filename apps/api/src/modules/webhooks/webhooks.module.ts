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
import { everyStoreSchedule } from '../../runtime/queue/every-store-schedule.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import type { SecretBox } from '../../runtime/security/key-management.ts';
import { OutboundFetcher } from '../../runtime/security/outbound-fetcher.ts';
import { API_ENV, CLOCK, ID_GENERATOR, LOGGER, SECRET_BOX } from '../../runtime/tokens.ts';
import { AppListeners, AppsWorkerModule } from '../apps/index.ts';
import { BillingModule, EntitlementsService } from '../billing/index.ts';
import { StoreDirectory, TenancyWorkerModule } from '../tenancy/index.ts';
import { AppWebhooks } from './application/app-webhooks.ts';
import type { WebhookDependencies } from './application/ports.ts';
import { QueueDeliveries } from './application/queueing.ts';
import { ResumeDeliveries, SendDeliveries } from './application/sending.ts';
import { Webhooks } from './application/webhooks.ts';
import { PostgresDeliveries, PostgresWebhooks } from './infrastructure/postgres-webhooks.ts';
import {
  allowedUrl,
  createSecret,
  outboundSender,
  recordGivenUp,
  secretVault,
} from './infrastructure/webhook-adapters.ts';
import {
  requestSending,
  resumeWebhooksJob,
  resumeWebhooksScheduleJob,
} from './infrastructure/webhook-jobs.ts';
import { AppWebhooksSubscriber } from './interface/app-webhooks.subscriber.ts';
import { ResumeWebhooksProcessor, SendWebhookProcessor } from './interface/webhook.processors.ts';
import { WebhookTopicsSubscriber } from './interface/webhook-topics.subscriber.ts';
import { WebhooksController } from './interface/webhooks.controller.ts';
import {
  RESUME_WEBHOOKS_SCHEDULE,
  WEBHOOK_DEPENDENCIES,
  WEBHOOK_FETCHER,
  WEBHOOKS_QUEUE,
} from './webhooks.tokens.ts';

@Injectable()
class WebhooksQueueCloser implements OnApplicationShutdown {
  readonly #queue: Queue;

  constructor(@Inject(WEBHOOKS_QUEUE) queue: Queue) {
    this.#queue = queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
  }
}

/** What both processes build the same way. */
const sharedProviders: FactoryProvider[] = [
  {
    provide: WEBHOOKS_QUEUE,
    inject: [API_ENV],
    useFactory: (env: ApiEnv): Queue =>
      new Queue('webhooks-out', producerQueueOptions(env, 'sb-webhooks')),
  },
  { provide: WEBHOOK_FETCHER, useFactory: () => new OutboundFetcher() },
  {
    provide: WEBHOOK_DEPENDENCIES,
    inject: [CLOCK, ID_GENERATOR, UnitOfWork, SECRET_BOX, WEBHOOKS_QUEUE, LOGGER],
    useFactory: (
      clock: Clock,
      ids: IdGenerator,
      units: UnitOfWork,
      box: SecretBox,
      queue: Queue,
      logger: Logger,
    ): WebhookDependencies => ({
      clock,
      ids,
      webhooks: () => new PostgresWebhooks(units.scope),
      deliveries: () => new PostgresDeliveries(units.scope),
      vault: secretVault(box, units),
      requestSending: requestSending(queue, units, clock, (error) => {
        logger.warn(
          { event: 'webhooks.run_not_queued', err: error },
          'Webhook deliveries could not be queued; they are sent with the next look for late ones',
        );
      }),
    }),
  },
];

/** The webhooks module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [BillingModule],
  controllers: [WebhooksController],
  providers: [
    ...sharedProviders,
    WebhooksQueueCloser,
    {
      provide: Webhooks,
      inject: [WEBHOOK_DEPENDENCIES, WEBHOOK_FETCHER, EntitlementsService],
      useFactory: (
        deps: WebhookDependencies,
        fetcher: OutboundFetcher,
        entitlements: EntitlementsService,
      ) =>
        new Webhooks({
          ...deps,
          createSecret,
          isAllowedUrl: allowedUrl(fetcher),
          assertIncluded: (storeId) => entitlements.assertFeature(storeId, 'api.access'),
        }),
    },
  ],
})
export class WebhooksModule {}

/** The webhooks module of the worker: it turns events into deliveries, and sends them. */
@Module({
  imports: [AppsWorkerModule, BillingModule, TenancyWorkerModule],
  providers: [
    ...sharedProviders,
    WebhooksQueueCloser,
    {
      provide: AppWebhooks,
      inject: [WEBHOOK_DEPENDENCIES, AppListeners],
      useFactory: (deps: WebhookDependencies, apps: AppListeners) =>
        new AppWebhooks({ ...deps, apps }),
    },
    {
      provide: AppWebhooksSubscriber,
      inject: [AppWebhooks],
      useFactory: (webhooks: AppWebhooks) => new AppWebhooksSubscriber(webhooks),
    },
    {
      provide: WebhookTopicsSubscriber,
      inject: [WEBHOOK_DEPENDENCIES, UnitOfWork, EntitlementsService, AppListeners],
      useFactory: (
        deps: WebhookDependencies,
        units: UnitOfWork,
        entitlements: EntitlementsService,
        apps: AppListeners,
      ) =>
        new WebhookTopicsSubscriber(
          new QueueDeliveries({
            ...deps,
            apps,
            isIncluded: (storeId) => entitlements.has(storeId, 'api.access'),
          }),
          units,
        ),
    },
    {
      provide: SendWebhookProcessor,
      inject: [
        WEBHOOK_DEPENDENCIES,
        WEBHOOK_FETCHER,
        UnitOfWork,
        WEBHOOKS_QUEUE,
        CLOCK,
        AppListeners,
      ],
      useFactory: (
        deps: WebhookDependencies,
        fetcher: OutboundFetcher,
        units: UnitOfWork,
        queue: Queue,
        clock: Clock,
        apps: AppListeners,
      ) =>
        new SendWebhookProcessor(
          new SendDeliveries({
            ...deps,
            apps,
            send: outboundSender(fetcher),
            gaveUp: recordGivenUp(units, clock),
          }),
          units,
          queue,
          clock,
        ),
    },
    {
      provide: ResumeWebhooksProcessor,
      inject: [WEBHOOK_DEPENDENCIES, AppWebhooks, UnitOfWork],
      useFactory: (deps: WebhookDependencies, apps: AppWebhooks, units: UnitOfWork) =>
        new ResumeWebhooksProcessor(new ResumeDeliveries(deps), apps, units),
    },
    everyStoreSchedule({
      token: RESUME_WEBHOOKS_SCHEDULE,
      stores: StoreDirectory,
      job: resumeWebhooksScheduleJob,
      storeJob: resumeWebhooksJob,
      period: 'tenMinutes',
    }),
  ],
  exports: [
    AppWebhooksSubscriber,
    RESUME_WEBHOOKS_SCHEDULE,
    ResumeWebhooksProcessor,
    SendWebhookProcessor,
    WebhookTopicsSubscriber,
  ],
})
export class WebhooksWorkerModule {}
