// Counts the steps before an account (P7.9.2), for the site and the sign-up page.
import { createHash } from 'node:crypto';

import { Controller, Inject, Ip } from '@nestjs/common';
import { recordFunnelStep, type RouteInput } from '@sb/contracts';
import { appError, type Clock } from '@sb/core';

import { ContractInput, Endpoint } from '../../runtime/http/endpoint.ts';
import { AppErrorException } from '../../runtime/http/problem-filter.ts';
import type { RateLimiter } from '../../runtime/http/rate-limit.ts';
import { CLOCK, RATE_LIMITER } from '../../runtime/tokens.ts';
import { FunnelCounter } from '../funnel.ts';

/** An office shares an address; a script that counts itself up does not get far. */
const PER_ADDRESS = Object.freeze({ burst: 20, ratePerSecond: 60 / 3_600 });

@Controller()
export class SiteController {
  readonly #funnel: FunnelCounter;
  readonly #limiter: RateLimiter;
  readonly #clock: Clock;

  constructor(
    @Inject(FunnelCounter) funnel: FunnelCounter,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#funnel = funnel;
    this.#limiter = limiter;
    this.#clock = clock;
  }

  @Endpoint(recordFunnelStep)
  async record(
    @ContractInput() { body }: RouteInput<typeof recordFunnelStep>,
    @Ip() ip: string,
  ): Promise<void> {
    const from = createHash('sha256').update(ip).digest('hex');
    const { allowed, retryAfterSeconds } = await this.#limiter.take(
      `ratelimit:funnel:${from}`,
      PER_ADDRESS,
    );
    if (!allowed) {
      throw new AppErrorException(
        appError('rate_limited', 'Counted enough for now.', { meta: { retryAfterSeconds } }),
      );
    }
    await this.#funnel.count(body.step, this.#clock.now());
  }
}
