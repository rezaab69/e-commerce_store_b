// The publishable keys this process has seen lately (system architecture §9), so that a headless
// storefront's requests do not each read the table. Only keys that exist are kept: made-up ones
// would fill the cache. Deleting a key tells every process; the time to live is the backstop.
import type { Clock } from '@sb/core';

import { EVERY_KEY } from '../../../runtime/cache/cache-invalidation.ts';
import { ExpiringCache } from '../../../runtime/cache/expiring-cache.ts';
import type { KeyLookup, PublishableKeyRecord } from '../application/ports.ts';

const PUBLISHABLE_KEYS_TOPIC = 'storefront.publishable_keys';

const TTL_MS = 60_000;

interface Invalidation {
  subscribe(topic: string, handler: (key: string) => void): void;
  publish(topic: string, key: string): Promise<void>;
}

export class CachedKeyLookup implements KeyLookup {
  readonly #cache: ExpiringCache<string, PublishableKeyRecord | null>;
  readonly #load: (key: string) => Promise<PublishableKeyRecord | null>;
  readonly #invalidation: Invalidation;

  constructor(
    load: (key: string) => Promise<PublishableKeyRecord | null>,
    clock: Clock,
    invalidation: Invalidation,
  ) {
    this.#load = load;
    this.#invalidation = invalidation;
    this.#cache = new ExpiringCache(clock, TTL_MS, undefined, (record) => record !== null);
    invalidation.subscribe(PUBLISHABLE_KEYS_TOPIC, (key) => {
      if (key === EVERY_KEY) this.#cache.clear();
      else this.#cache.delete(key);
    });
  }

  known(key: string): PublishableKeyRecord | undefined {
    return this.#cache.peek(key) ?? undefined;
  }

  find(key: string): Promise<PublishableKeyRecord | null> {
    return this.#cache.get(key, () => this.#load(key));
  }

  /** Drops the key in every process; call it after its deletion committed. */
  forget(key: string): Promise<void> {
    return this.#invalidation.publish(PUBLISHABLE_KEYS_TOPIC, key);
  }
}
