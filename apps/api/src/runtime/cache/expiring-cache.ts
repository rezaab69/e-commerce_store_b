// An in-process cache with a time to live (system architecture §9): each process keeps its own,
// and `CacheInvalidationBus` tells every process when an entry changed, so the time to live is
// only the backstop. Concurrent readers of a missing key share one load.
import { type Clock, invariant } from '@sb/core';

interface Entry<V> {
  readonly value: V;
  readonly expiresAt: number;
}

export class ExpiringCache<K, V> {
  readonly #clock: Clock;
  readonly #ttlMs: number;
  readonly #capacity: number;
  readonly #keeps: (value: V) => boolean;
  readonly #entries = new Map<K, Entry<V>>();
  readonly #loading = new Map<K, Promise<V>>();
  /** Bumped by every invalidation, so a load that began before one keeps nothing. */
  #generation = 0;

  /** `keeps` leaves a loaded value uncached, for example what was not found. */
  constructor(
    clock: Clock,
    ttlMs: number,
    capacity = 10_000,
    keeps: (value: V) => boolean = () => true,
  ) {
    this.#clock = clock;
    this.#ttlMs = ttlMs;
    this.#capacity = capacity;
    this.#keeps = keeps;
  }

  /** The key's value if it is cached and fresh; loads nothing. */
  peek(key: K): V | undefined {
    const entry = this.#entries.get(key);
    return entry !== undefined && entry.expiresAt > this.#clock.now().getTime()
      ? entry.value
      : undefined;
  }

  /** The key's value: cached while fresh, otherwise from `load`, which then caches it. */
  get(key: K, load: () => Promise<V>): Promise<V> {
    const now = this.#clock.now().getTime();
    const entry = this.#entries.get(key);
    if (entry !== undefined && entry.expiresAt > now) return Promise.resolve(entry.value);
    const pending = this.#loading.get(key);
    if (pending !== undefined) return pending;
    const generation = this.#generation;
    const loading = load()
      .then((value) => {
        if (generation === this.#generation) this.#store(key, value);
        return value;
      })
      .finally(() => {
        if (this.#loading.get(key) === loading) this.#loading.delete(key);
      });
    this.#loading.set(key, loading);
    return loading;
  }

  /**
   * The values of several keys: the fresh ones from the cache, the others from one call of
   * `loadMany`, which then caches them.
   *
   * @throws {InvariantError} when `loadMany` leaves a key out.
   */
  async getMany(
    keys: readonly K[],
    loadMany: (missing: readonly K[]) => Promise<ReadonlyMap<K, V>>,
  ): Promise<ReadonlyMap<K, V>> {
    const now = this.#clock.now().getTime();
    const values = new Map<K, V>();
    const missing: K[] = [];
    for (const key of keys) {
      const entry = this.#entries.get(key);
      if (entry !== undefined && entry.expiresAt > now) values.set(key, entry.value);
      else if (!missing.includes(key)) missing.push(key);
    }
    if (missing.length === 0) return values;
    const generation = this.#generation;
    const loaded = await loadMany(missing);
    for (const key of missing) {
      invariant(loaded.has(key), `The cache's load left out ${String(key)}`);
      // Verified boundary: `has` just confirmed the key.
      const value = loaded.get(key) as V;
      if (generation === this.#generation) this.#store(key, value);
      values.set(key, value);
    }
    return new Map(keys.map((key) => [key, values.get(key) as V]));
  }

  delete(key: K): void {
    this.#generation += 1;
    this.#entries.delete(key);
    this.#loading.delete(key);
  }

  clear(): void {
    this.#generation += 1;
    this.#entries.clear();
    this.#loading.clear();
  }

  #store(key: K, value: V): void {
    if (!this.#keeps(value)) return;
    this.#entries.delete(key);
    if (this.#entries.size >= this.#capacity) {
      const oldest = this.#entries.keys().next();
      if (oldest.done !== true) this.#entries.delete(oldest.value);
    }
    this.#entries.set(key, { value, expiresAt: this.#clock.now().getTime() + this.#ttlMs });
  }
}
