// The shared cache's Valkey (P3.9.1), in the layout `@sb/contracts/shared-cache` fixes with the
// worker: an answer is a hash under a digest of its cache key, with its tags beside it, read with
// its tags' invalidations in one script. Commands fail at once while Valkey is unreachable (no
// offline queue, a short timeout), and the cache falls back to the instance's own.
import { createHash } from 'node:crypto';

import {
  ENTRY_KEY_PREFIX,
  LOCK_KEY_PREFIX,
  LOOKUP_SCRIPT,
  microsOf,
  SHARED_CACHE_ENTRY_TTL_SECONDS,
  TAG_KEY_PREFIX,
  UNLOCK_SCRIPT,
} from '@sb/contracts/shared-cache';
import { Redis } from 'ioredis';
import { z } from 'zod';

import type { Lookup, SharedCacheBackend, StoredAnswer } from './shared-cache.ts';

/** What the backend needs of a Valkey client. */
export type ValkeyCommands = Pick<Redis, 'eval' | 'set' | 'del' | 'multi'>;

const Stored = z.object({
  body: z.string(),
  headers: z.array(z.tuple([z.string(), z.string()])),
  etag: z.string().nullable(),
  tags: z.array(z.string()),
  storedAt: z.number(),
  freshUntil: z.number(),
});

const LookupReply = z.tuple([z.string().nullable(), z.string(), z.string(), z.string()]);

/** A cache key's digest: keys stay short whatever the address. */
function digestOf(key: string): string {
  return createHash('sha256').update(key).digest('base64url');
}

export class ValkeyCacheBackend implements SharedCacheBackend {
  readonly #valkey: ValkeyCommands;

  constructor(valkey: ValkeyCommands) {
    this.#valkey = valkey;
  }

  async lookup(key: string): Promise<Lookup> {
    const reply = LookupReply.parse(
      await this.#valkey.eval(LOOKUP_SCRIPT, 1, ENTRY_KEY_PREFIX + digestOf(key), TAG_KEY_PREFIX),
    );
    const [data, latest, seconds, micros] = reply;
    const parsed = data === null ? null : Stored.safeParse(JSON.parse(data));
    return {
      // An entry of another shape (an older release's) counts as none.
      entry: parsed?.success === true ? parsed.data : null,
      invalidatedAt: Number(latest),
      now: microsOf(seconds, micros),
    };
  }

  async store(key: string, entry: StoredAnswer): Promise<void> {
    const entryKey = ENTRY_KEY_PREFIX + digestOf(key);
    const replies = await this.#valkey
      .multi()
      .hset(entryKey, { d: JSON.stringify(entry), t: entry.tags.join(',') })
      .expire(entryKey, SHARED_CACHE_ENTRY_TTL_SECONDS)
      .exec();
    const failed = replies?.find(([error]) => error !== null)?.[0];
    if (failed !== undefined && failed !== null) throw failed;
  }

  async remove(key: string): Promise<void> {
    await this.#valkey.del(ENTRY_KEY_PREFIX + digestOf(key));
  }

  async lock(key: string, token: string, ms: number): Promise<boolean> {
    return (
      (await this.#valkey.set(LOCK_KEY_PREFIX + digestOf(key), token, 'PX', ms, 'NX')) === 'OK'
    );
  }

  async unlock(key: string, token: string): Promise<void> {
    await this.#valkey.eval(UNLOCK_SCRIPT, 1, LOCK_KEY_PREFIX + digestOf(key), token);
  }
}

/**
 * The storefront's Valkey client. It connects in the background and reconnects by itself; until it
 * is ready every command fails at once, and none waits longer than `commandTimeoutMs`.
 */
export function createValkeyClient(
  url: string,
  {
    commandTimeoutMs = 250,
    onError = () => undefined,
  }: { commandTimeoutMs?: number; onError?: (error: Error) => void } = {},
): Redis {
  const client = new Redis(url, {
    connectionName: 'sb-storefront',
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    commandTimeout: commandTimeoutMs,
  });
  client.on('error', onError);
  client.connect().catch(() => undefined);
  return client;
}

/**
 * Listens to a channel on a connection of its own, for as long as the process runs. `onListening`
 * is called each time it begins to, so also after an outage.
 */
export function listenTo(
  url: string,
  channel: string,
  {
    onMessage,
    onListening,
  }: { readonly onMessage: (message: string) => void; readonly onListening: () => void },
): Redis {
  const client = new Redis(url, {
    connectionName: 'sb-storefront-listener',
    lazyConnect: true,
    // Subscribed by hand on every connection, to know when it listens again.
    autoResubscribe: false,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
  });
  // The shared cache's own connection reports an outage.
  client.on('error', () => undefined);
  client.on('message', (_channel, message) => {
    onMessage(message);
  });
  client.on('ready', () => {
    client.subscribe(channel).then(onListening, () => undefined);
  });
  client.connect().catch(() => undefined);
  return client;
}
