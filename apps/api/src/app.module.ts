import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import type { ErrorReporter } from '@sb/telemetry';
import type { Logger } from 'pino';

import type { ApiEnv } from './env.ts';
import { BUSINESS_MODULES } from './modules/modules.ts';
import { ConsoleModule } from './system/console/console.module.ts';
import { CacheModule } from './runtime/cache/cache.module.ts';
import { DatabaseModule } from './runtime/database/database.module.ts';
import { HealthModule } from './runtime/health/health.module.ts';
import { EndpointInterceptor } from './runtime/http/endpoint.ts';
import { ProblemFilter } from './runtime/http/problem-filter.ts';
import { RateLimitModule } from './runtime/http/rate-limit.module.ts';
import { RuntimeModule } from './runtime/runtime.module.ts';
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
        RateLimitModule,
        HealthModule,
        ...BUSINESS_MODULES,
        ConsoleModule,
      ],
      providers: [
        // Every failure becomes problem details, and every handler is bound to its contract.
        { provide: APP_FILTER, useClass: ProblemFilter },
        { provide: APP_INTERCEPTOR, useClass: EndpointInterceptor },
      ],
    };
  }
}
