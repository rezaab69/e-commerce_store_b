// The Platform API's routes (P7-WP4), in the HTTP process. They look across customers and act for the
// platform, so they live beside the platform's command line and not in a business module, whose use
// cases they call. They use the runtime role: what a store sells stays behind row-level security, and
// nobody becomes staff through the API.
import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Clock } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

import type { ApiEnv } from '../../env.ts';
import { BillingModule } from '../../modules/billing/index.ts';
import { IdentityModule } from '../../modules/identity/index.ts';
import { FlagAdmin } from '../../modules/platform/application/flag-admin.ts';
import { ConsoleSessionModule, PlatformModule } from '../../modules/platform/index.ts';
import { PostgresFlagRepository } from '../../modules/platform/infrastructure/postgres-platform-repositories.ts';
import { TenancyModule } from '../../modules/tenancy/index.ts';
import { DEFAULT_THEME_SLUG } from '../../modules/themes/index.ts';
import type { CacheInvalidationBus } from '../../runtime/cache/cache-invalidation.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import { API_ENV, CACHE_INVALIDATION, CLOCK, DATABASE, VALKEY } from '../../runtime/tokens.ts';
import { Announcements } from '../announcements.ts';
import { FunnelCounter } from '../funnel.ts';
import { SecondFactorReset } from '../second-factor-reset.ts';
import { Waitlist } from '../waitlist.ts';
import { AbuseReports } from './abuse-reports.ts';
import { AnnouncementsController } from './announcements.controller.ts';
import { ConsoleChanges } from './console-changes.ts';
import { ConsoleDirectory } from './console-directory.ts';
import { ConsoleCustomersController } from './customers.controller.ts';
import { Oversight } from './oversight.ts';
import { CONSOLE_EMAIL_QUEUE } from './console.tokens.ts';
import { ConsolePlatformController } from './platform.controller.ts';
import { ReportAbuseController } from './report-abuse.controller.ts';
import { SiteController } from './site.controller.ts';
import { ThemeShelf } from './theme-shelf.ts';
import { AppReviews } from './app-reviews.ts';
import { AppReviewsController } from './app-reviews.controller.ts';
import { ThemeReviews } from './theme-reviews.ts';
import { ThemeReviewsController } from './theme-reviews.controller.ts';
import { ConsoleTrustController } from './trust.controller.ts';
import { WaitlistController } from './waitlist.controller.ts';

@Injectable()
class EmailQueueCloser implements OnApplicationShutdown {
  readonly #queue: Queue;

  constructor(@Inject(CONSOLE_EMAIL_QUEUE) queue: Queue) {
    this.#queue = queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
  }
}

@Module({
  imports: [BillingModule, ConsoleSessionModule, IdentityModule, PlatformModule, TenancyModule],
  controllers: [
    ConsoleCustomersController,
    ConsoleTrustController,
    ConsolePlatformController,
    ThemeReviewsController,
    AppReviewsController,
    ReportAbuseController,
    AnnouncementsController,
    SiteController,
    WaitlistController,
  ],
  providers: [
    ConsoleChanges,
    {
      provide: CONSOLE_EMAIL_QUEUE,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): Queue =>
        new Queue('email', producerQueueOptions(env, 'sb-api-console-email')),
    },
    EmailQueueCloser,
    {
      provide: SecondFactorReset,
      inject: [DATABASE, CONSOLE_EMAIL_QUEUE, CLOCK],
      useFactory: (db: RuntimeDatabase, queue: Queue, clock: Clock) =>
        new SecondFactorReset(db, queue, clock),
    },
    {
      provide: ConsoleDirectory,
      inject: [DATABASE, CLOCK],
      useFactory: (db: RuntimeDatabase, clock: Clock) => new ConsoleDirectory(db, clock),
    },
    {
      provide: AbuseReports,
      inject: [DATABASE],
      useFactory: (db: RuntimeDatabase) => new AbuseReports(db),
    },
    {
      provide: Announcements,
      inject: [DATABASE],
      useFactory: (db: RuntimeDatabase) => new Announcements(db),
    },
    {
      provide: Waitlist,
      inject: [DATABASE],
      useFactory: (db: RuntimeDatabase) => new Waitlist(db),
    },
    {
      provide: FunnelCounter,
      inject: [VALKEY],
      useFactory: (valkey: Redis) => new FunnelCounter(valkey),
    },
    {
      provide: Oversight,
      inject: [DATABASE],
      useFactory: (db: RuntimeDatabase) => new Oversight(db),
    },
    {
      provide: AppReviews,
      inject: [DATABASE],
      useFactory: (db: RuntimeDatabase) => new AppReviews(db),
    },
    {
      provide: ThemeReviews,
      inject: [DATABASE],
      useFactory: (db: RuntimeDatabase) => new ThemeReviews(db),
    },
    {
      provide: ThemeShelf,
      inject: [DATABASE],
      useFactory: (db: RuntimeDatabase) => new ThemeShelf(db, DEFAULT_THEME_SLUG),
    },
    {
      provide: FlagAdmin,
      inject: [DATABASE, CLOCK, CACHE_INVALIDATION],
      useFactory: (db: RuntimeDatabase, clock: Clock, bus: CacheInvalidationBus) =>
        new FlagAdmin(new PostgresFlagRepository(db), clock, (topic, key) =>
          bus.publish(topic, key),
        ),
    },
  ],
  // The endpoint interceptor of the application asks it who a request of the console is from.
  exports: [ConsoleSessionModule],
})
export class ConsoleModule {}
