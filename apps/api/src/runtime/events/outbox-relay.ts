// The outbox relay of the worker process (system architecture §10.1): publishes batch after batch
// while there are events, then looks again every half second. Several workers may run it: their
// claims never overlap. While PostgreSQL or Valkey is unreachable it waits longer between tries
// and logs the outage once. `sb.outbox.lag` is how long the oldest unpublished event has waited.
import { setTimeout as sleep } from 'node:timers/promises';

import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { metrics, type ObservableResult } from '@opentelemetry/api';
import type { Clock } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';
import { Queue } from 'bullmq';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import { producerQueueOptions } from '../queue/job.ts';
import { API_ENV, CLOCK, DATABASE, EVENT_SUBSCRIBERS, LOGGER } from '../tokens.ts';
import { OutboxPublisher } from './outbox-publisher.ts';
import { checkSubscribers, type EventSubscriber } from './subscriber.ts';

/** What the loop needs of the publisher. */
export interface BatchPublisher {
  /** Publishes one batch; how many events it published. */
  publishBatch(): Promise<number>;
  lagSeconds(): Promise<number>;
}

export interface RelayLoopOptions {
  /** How long to wait when there is nothing to publish. */
  readonly idleMs?: number;
  /** The longest wait between tries while PostgreSQL or Valkey is unreachable. */
  readonly maxBackoffMs?: number;
}

/** Publishes batch after batch while there are events, then looks again after `idleMs`. */
export class RelayLoop {
  readonly #publisher: BatchPublisher;
  readonly #logger: Logger;
  readonly #idleMs: number;
  readonly #maxBackoffMs: number;
  #running: Promise<void> | undefined;
  #stopping = false;
  readonly #wake = new AbortController();
  #lagSeconds = 0;

  constructor(publisher: BatchPublisher, logger: Logger, options: RelayLoopOptions = {}) {
    this.#publisher = publisher;
    this.#logger = logger;
    this.#idleMs = options.idleMs ?? 500;
    this.#maxBackoffMs = options.maxBackoffMs ?? 10_000;
  }

  /** The lag measured after the last batch. */
  get lagSeconds(): number {
    return this.#lagSeconds;
  }

  start(): void {
    this.#running ??= this.#loop();
  }

  /** Stops after the batch in progress. */
  async stop(): Promise<void> {
    this.#stopping = true;
    this.#wake.abort();
    await this.#running;
  }

  async #loop(): Promise<void> {
    let failures = 0;
    while (!this.#stopping) {
      let published = 0;
      try {
        published = await this.#publisher.publishBatch();
        this.#lagSeconds = await this.#publisher.lagSeconds();
        if (failures > 0) {
          this.#logger.info({ event: 'outbox.relay_recovered', failures }, 'Publishing again');
        }
        failures = 0;
      } catch (error) {
        if (failures === 0) {
          this.#logger.error({ event: 'outbox.relay_failed', err: error }, 'Cannot publish events');
        }
        failures += 1;
      }
      if (published > 0 && failures === 0) continue;
      const wait =
        failures === 0 ? this.#idleMs : Math.min(this.#maxBackoffMs, this.#idleMs * 2 ** failures);
      await this.#pause(wait);
    }
  }

  async #pause(ms: number): Promise<void> {
    try {
      await sleep(ms, undefined, { signal: this.#wake.signal });
    } catch {
      // Woken up to stop.
    }
  }
}

@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, OnModuleDestroy {
  readonly #queue: Queue;
  readonly #loop: RelayLoop;
  readonly #logger: Logger;
  #stopObserving: () => void = () => undefined;

  constructor(
    @Inject(DATABASE) db: RuntimeDatabase,
    @Inject(EVENT_SUBSCRIBERS) subscribers: readonly EventSubscriber[],
    @Inject(API_ENV) env: ApiEnv,
    @Inject(LOGGER) logger: Logger,
    @Inject(CLOCK) clock: Clock,
  ) {
    checkSubscribers(subscribers);
    this.#queue = new Queue('events', producerQueueOptions(env, 'sb-outbox-relay'));
    this.#loop = new RelayLoop(new OutboxPublisher(db, this.#queue, subscribers, clock), logger);
    this.#logger = logger;
  }

  onApplicationBootstrap(): void {
    const meter = metrics.getMeter('@sb/api');
    const lag = meter.createObservableGauge('sb.outbox.lag', {
      unit: 's',
      description: 'How long the oldest unpublished event has waited; 0 when none waits.',
    });
    const observe = (result: ObservableResult): void => {
      result.observe(this.#loop.lagSeconds);
    };
    lag.addCallback(observe);
    this.#stopObserving = () => {
      lag.removeCallback(observe);
    };
    this.#loop.start();
    this.#logger.info({ event: 'outbox.relay_started' }, 'Publishing the outbox');
  }

  async onModuleDestroy(): Promise<void> {
    this.#stopObserving();
    await this.#loop.stop();
    await this.#queue.close();
  }
}
