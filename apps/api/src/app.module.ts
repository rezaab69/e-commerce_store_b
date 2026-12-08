import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import type { Clock } from '@sb/core';
import type { ErrorReporter } from '@sb/telemetry';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';

import type { ApiEnv } from './env.ts';
import { BUSINESS_MODULES } from './modules/modules.ts';
import { CacheModule } from './runtime/cache/cache.module.ts';
import { DatabaseModule } from './runtime/database/database.module.ts';
import { HealthModule } from './runtime/health/health.module.ts';
import { EndpointInterceptor } from './runtime/http/endpoint.ts';
import { ProblemFilter } from './runtime/http/problem-filter.ts';
import {
  InProcessRateLimiter,
  type RateLimiter,
  ValkeyRateLimiter,
} from './runtime/http/rate-limit.ts';
import { RuntimeModule } from './runtime/runtime.module.ts';
import { oncePerMinute } from './runtime/logging/throttled-report.ts';
import { CLOCK, LOGGER, RATE_LIMITER, VALKEY } from './runtime/tokens.ts';
import { ValkeyModule } from './runtime/valkey/valkey.module.ts';

/** The root module of the HTTP process. */
@Module({})
export class AppModule {
  static forRoot(env: ApiEnv, logger: Logger, errors?: ErrorReporter): DynamicModule {
    return {
      module: AppModule,
      imports: [
        RuntimeModule.forRoot(env, logger, errors),
        DatabaseModule,
        ValkeyModule,
        CacheModule,
        HealthModule,
        ...BUSINESS_MODULES,
      ],
      providers: [
        // Every failure becomes problem details, and every handler is bound to its contract.
        { provide: APP_FILTER, useClass: ProblemFilter },
        { provide: APP_INTERCEPTOR, useClass: EndpointInterceptor },
        // Shared buckets in Valkey; the process's own while Valkey is down.
        {
          provide: RATE_LIMITER,
          inject: [VALKEY, CLOCK, LOGGER],
          useFactory: (valkey: Redis, clock: Clock, log: Logger): RateLimiter =>
            new ValkeyRateLimiter(
              valkey,
              clock,
              new InProcessRateLimiter(clock),
              oncePerMinute(clock, (error) => {
                log.warn(
                  { event: 'http.rate_limited_in_process', err: error },
                  'Valkey is unreachable: rate limits are counted in this process',
                );
              }),
            ),
        },
      ],
    };
  }
}
