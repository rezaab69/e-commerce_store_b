// The timetable of a module's per-store work as a provider of its worker module: it makes the store
// jobs (`EveryStoreProcessor`) through a producer queue of its own, closed as the worker stops.
import type { FactoryProvider, InjectionToken, OnApplicationShutdown } from '@nestjs/common';
import type { Clock } from '@sb/core';
import { Queue } from 'bullmq';

import type { ApiEnv } from '../../env.ts';
import { API_ENV, CLOCK } from '../tokens.ts';
import { EveryStoreProcessor, type PERIODS } from './every-store.ts';
import { type JobDefinition, producerQueueOptions } from './job.ts';
import type { TenantJobDefinition } from './tenant-job.ts';

type StoreList = ConstructorParameters<typeof EveryStoreProcessor>[3]['stores'];

class EveryStoreSchedule extends EveryStoreProcessor implements OnApplicationShutdown {
  readonly #queue: Queue;

  constructor(
    job: JobDefinition,
    storeJob: TenantJobDefinition,
    period: keyof typeof PERIODS,
    deps: { readonly stores: StoreList; readonly queue: Queue; readonly clock: Clock },
  ) {
    super(job, storeJob, period, deps);
    this.#queue = deps.queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
  }
}

export function everyStoreSchedule({
  token,
  stores,
  job,
  storeJob,
  period,
}: {
  readonly token: symbol;
  /** Provides the platform's stores: tenancy's `StoreDirectory`. */
  readonly stores: InjectionToken<StoreList>;
  readonly job: JobDefinition;
  readonly storeJob: TenantJobDefinition;
  readonly period: keyof typeof PERIODS;
}): FactoryProvider {
  return {
    provide: token,
    inject: [API_ENV, stores, CLOCK],
    useFactory: (env: ApiEnv, directory: StoreList, clock: Clock) =>
      new EveryStoreSchedule(job, storeJob, period, {
        stores: directory,
        queue: new Queue(job.queue, producerQueueOptions(env, `sb-worker-${job.name}`)),
        clock,
      }),
  };
}
