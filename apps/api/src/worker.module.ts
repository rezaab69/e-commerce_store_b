import { type DynamicModule, Module } from '@nestjs/common';
import type { ErrorReporter } from '@sb/telemetry';
import type { Logger } from 'pino';

import type { ApiEnv } from './env.ts';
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
import { InvitationEmailProcessor, TenancyWorkerModule } from './modules/tenancy/index.ts';
import { DatabaseModule } from './runtime/database/database.module.ts';
import { EmailModule } from './runtime/email/email.module.ts';
import { PostgresDeliveryStore } from './runtime/events/delivery-store.ts';
import { EventDeliveryProcessor } from './runtime/events/event-delivery.processor.ts';
import { OutboxRelay } from './runtime/events/outbox-relay.ts';
import { IdempotencyCleanupProcessor } from './runtime/http/idempotency-cleanup.processor.ts';
import type { EventSubscriber } from './runtime/events/subscriber.ts';
import { type JobProcessor, WorkerHost } from './runtime/queue/worker-host.ts';
import { RuntimeModule } from './runtime/runtime.module.ts';
import { EVENT_SUBSCRIBERS, JOB_PROCESSORS } from './runtime/tokens.ts';
import { PartitionMaintenanceProcessor } from './system/partition-maintenance.ts';
import { SystemWorkerModule } from './system/system.module.ts';

/**
 * The event subscribers of the modules (system architecture §10.1). None so far: the first
 * consumers (search, cache, notifications) arrive with their modules.
 */
const SUBSCRIBERS: readonly EventSubscriber[] = [];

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
        EmailModule,
        IdentityWorkerModule,
        TenancyWorkerModule,
        MediaWorkerModule,
        SystemWorkerModule,
      ],
      providers: [
        { provide: EVENT_SUBSCRIBERS, useValue: SUBSCRIBERS },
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
            InvitationEmailProcessor,
            MediaInspectionProcessor,
            MediaCleanupProcessor,
            MediaCleanupScheduleProcessor,
            EventDeliveryProcessor,
            PartitionMaintenanceProcessor,
          ],
          useFactory: (...processors: JobProcessor[]): JobProcessor[] => processors,
        },
        WorkerHost,
      ],
    };
  }
}
