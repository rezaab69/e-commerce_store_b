import { Global, Module } from '@nestjs/common';
import type { Clock } from '@sb/core';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';

import { oncePerMinute } from '../logging/throttled-report.ts';
import { CLOCK, LOGGER, RATE_LIMITER, VALKEY } from '../tokens.ts';
import { InProcessRateLimiter, type RateLimiter, ValkeyRateLimiter } from './rate-limit.ts';

/**
 * The HTTP process's rate limiter: buckets shared through Valkey, and the process's own while Valkey
 * is down. For every request, and for modules with limits of their own.
 */
@Global()
@Module({
  providers: [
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
  exports: [RATE_LIMITER],
})
export class RateLimitModule {}
