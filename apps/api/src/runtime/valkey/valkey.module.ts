// The Valkey client of the API and worker processes: caches, rate limits, the readiness check,
// and the search index's reindex flag in the worker. The API starts and serves without Valkey
// (system architecture §15), so the connection is opened in the background and retried, and commands fail fast while it is down.
import {
  Global,
  Inject,
  Injectable,
  Module,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { Redis } from 'ioredis';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import type { DependencyCheck } from '../health/readiness.ts';
import { API_ENV, LOGGER, VALKEY } from '../tokens.ts';

/** Every use is a quick one, in the same network. */
const COMMAND_TIMEOUT_MS = 500;

function createValkeyClient(env: ApiEnv, logger: Logger): Redis {
  const client = new Redis(env.VALKEY_URL, {
    connectionName: 'sb-api',
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    // A server that takes connections and answers nothing is down too. The first command finds out;
    // the connection is then dropped, and commands fail at once until a new one is ready.
    commandTimeout: COMMAND_TIMEOUT_MS,
    socketTimeout: COMMAND_TIMEOUT_MS,
  });
  // Every failed reconnection emits an error; report the outage once, and the recovery.
  let reported = false;
  client.on('ready', () => {
    if (reported) logger.info({ event: 'valkey.ready' }, 'Valkey is reachable again');
    reported = false;
  });
  client.on('error', (error: Error) => {
    if (reported) return;
    reported = true;
    logger.warn({ event: 'valkey.unavailable', err: error }, 'Valkey is unreachable; retrying');
  });
  return client;
}

/** Valkey is not critical: without it the API keeps serving, degraded. */
export function valkeyCheck(client: Redis): DependencyCheck {
  return {
    name: 'valkey',
    critical: false,
    check: async () => {
      await client.ping();
    },
  };
}

@Injectable()
class ValkeyConnection implements OnModuleInit, OnApplicationShutdown {
  readonly #client: Redis;

  constructor(@Inject(VALKEY) client: Redis) {
    this.#client = client;
  }

  onModuleInit(): void {
    // Not awaited: start-up does not wait for Valkey. Failures reach the error listener.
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
    { provide: VALKEY, inject: [API_ENV, LOGGER], useFactory: createValkeyClient },
    ValkeyConnection,
  ],
  exports: [VALKEY],
})
export class ValkeyModule {}
