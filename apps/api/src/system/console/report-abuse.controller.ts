// The form for everybody (P7.8.3; security §14): what somebody says about a store goes into the queue
// of the console. A few an hour from one address, and so many from everybody, so that a flood of
// reports hides none.
import { createHash } from 'node:crypto';

import { Controller, Inject, Ip } from '@nestjs/common';
import { reportAbuse, type RouteInput } from '@sb/contracts';
import { appError, type Clock, type IdGenerator } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';

import { asControlTransaction } from '../../runtime/database/control-transaction.ts';
import { ContractInput, Endpoint } from '../../runtime/http/endpoint.ts';
import { AppErrorException } from '../../runtime/http/problem-filter.ts';
import type { RateLimiter } from '../../runtime/http/rate-limit.ts';
import { CLOCK, DATABASE, ID_GENERATOR, RATE_LIMITER } from '../../runtime/tokens.ts';
import { AbuseReports } from './abuse-reports.ts';

const HOUR = 3_600;
const PER_ADDRESS = Object.freeze({ burst: 5, ratePerSecond: 10 / HOUR });
const FROM_EVERYBODY = Object.freeze({ burst: 60, ratePerSecond: 120 / HOUR });

@Controller()
export class ReportAbuseController {
  readonly #db: RuntimeDatabase;
  readonly #reports: AbuseReports;
  readonly #limiter: RateLimiter;
  readonly #ids: IdGenerator;
  readonly #clock: Clock;

  constructor(
    @Inject(DATABASE) db: RuntimeDatabase,
    @Inject(AbuseReports) reports: AbuseReports,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
    @Inject(ID_GENERATOR) ids: IdGenerator,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#db = db;
    this.#reports = reports;
    this.#limiter = limiter;
    this.#ids = ids;
    this.#clock = clock;
  }

  @Endpoint(reportAbuse)
  async report(
    @ContractInput() { body }: RouteInput<typeof reportAbuse>,
    @Ip() ip: string,
  ): Promise<void> {
    const from = createHash('sha256').update(ip).digest('hex');
    for (const [key, rule] of [
      [`ratelimit:abuse-report:${from}`, PER_ADDRESS],
      ['ratelimit:abuse-report:everybody', FROM_EVERYBODY],
    ] as const) {
      const { allowed, retryAfterSeconds } = await this.#limiter.take(key, rule);
      if (allowed) continue;
      throw new AppErrorException(
        appError('rate_limited', 'Too many reports. Wait before trying again.', {
          meta: { retryAfterSeconds },
        }),
      );
    }
    await this.#db.transaction((tx) =>
      this.#reports.file(asControlTransaction(tx), {
        ...body,
        id: this.#ids.next(),
        source: 'public',
        filedBy: null,
        now: this.#clock.now(),
      }),
    );
  }
}
