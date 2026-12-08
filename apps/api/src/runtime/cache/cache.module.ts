// The invalidation bus of the HTTP process over Valkey (system architecture §9). Subscribing
// needs a connection of its own: it listens on a duplicate of the process's Valkey client, opened
// in the background like that client, so the API starts and serves without Valkey.
import {
  Global,
  Inject,
  Injectable,
  Module,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import type { Clock } from '@sb/core';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';

import { CACHE_INVALIDATION, CLOCK, LOGGER, VALKEY } from '../tokens.ts';
import {
  CacheInvalidationBus,
  INVALIDATION_CHANNEL,
  type InvalidationChannel,
} from './cache-invalidation.ts';

const SUBSCRIBER = Symbol('CACHE_INVALIDATION_SUBSCRIBER');

/** Publishes with the process's client; listens on its own connection. */
export function valkeyChannel(publisher: Redis, subscriber: Redis): InvalidationChannel {
  return {
    publish: async (message) => {
      await publisher.publish(INVALIDATION_CHANNEL, message);
    },
    listen: (listener, resumed) => {
      let connectedBefore = false;
      subscriber.on('message', (channel: string, message: string) => {
        if (channel === INVALIDATION_CHANNEL) listener(message);
      });
      subscriber.on('ready', () => {
        subscriber.subscribe(INVALIDATION_CHANNEL).catch(() => undefined);
        if (connectedBefore) resumed();
        connectedBefore = true;
      });
    },
  };
}

@Injectable()
class SubscriberConnection implements OnModuleInit, OnApplicationShutdown {
  readonly #client: Redis;

  constructor(@Inject(SUBSCRIBER) client: Redis) {
    this.#client = client;
  }

  onModuleInit(): void {
    // Not awaited: start-up does not wait for Valkey. The time to live covers the gap.
    this.#client.connect().catch(() => undefined);
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.#client.status === 'ready') await this.#client.quit();
    else this.#client.disconnect();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: SUBSCRIBER,
      inject: [VALKEY],
      useFactory: (client: Redis): Redis =>
        client.duplicate({
          connectionName: 'sb-api-cache-invalidation',
          lazyConnect: true,
          // `listen` subscribes again on every `ready`.
          autoResubscribe: false,
          enableOfflineQueue: false,
        }),
    },
    SubscriberConnection,
    {
      provide: CACHE_INVALIDATION,
      inject: [VALKEY, SUBSCRIBER, CLOCK, LOGGER],
      useFactory: (publisher: Redis, subscriber: Redis, clock: Clock, logger: Logger) =>
        new CacheInvalidationBus(valkeyChannel(publisher, subscriber), clock, (error) => {
          logger.warn(
            { event: 'cache.invalidation_not_published', err: error },
            'A cache invalidation reached only this process; others expire their entries',
          );
        }),
    },
  ],
  exports: [CACHE_INVALIDATION],
})
export class CacheModule {}
