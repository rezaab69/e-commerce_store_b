// Store resolution by host (storefront §6, step 1; P3.4.1). The proxy normalizes the Host header and
// asks the host map, which keeps what the API answered for each hostname: a store for a while, and
// that no store is there for a shorter while (negative caching), so that neither a busy store nor
// a flood of unknown hosts sends a request to the API each time.
import type { getStorefrontStore, RouteReplyBody } from '@sb/contracts';

// A hostname of DNS labels, then an optional trailing dot and port.
const HOST_HEADER = /^([a-z0-9-]+(?:\.[a-z0-9-]+)*)\.?(?::\d{1,5})?$/;
const MAX_HOSTNAME_LENGTH = 253;

/** A Host header's hostname: lowercase, without port or trailing dot; `null` when malformed. */
export function normalizeHost(host: string | null): string | null {
  const hostname = HOST_HEADER.exec(host?.trim().toLowerCase() ?? '')?.[1];
  return hostname !== undefined && hostname.length <= MAX_HOSTNAME_LENGTH ? hostname : null;
}

/** The public profile of a store, as `GET /storefront/v1/store` answers it. */
export type StoreProfile = RouteReplyBody<typeof getStorefrontStore, 200>;

/**
 * Asks the API which store is served at a hostname: `null` when none is, and a rejection when the
 * API did not answer.
 */
export type HostLookup = (hostname: string) => Promise<StoreProfile | null>;

export interface HostMapOptions {
  readonly lookup: HostLookup;
  /** Milliseconds on a monotonic clock. */
  readonly now: () => number;
  /** How long a store is kept before the API is asked again. */
  readonly ttlMs?: number;
  /** How long it is kept that no store is at a hostname. */
  readonly negativeTtlMs?: number;
  /**
   * How long past its time a store is still served while the API does not answer, so that an API
   * outage does not take stores offline at once (system architecture §15).
   */
  readonly staleMs?: number;
  /** The most hostnames kept; the least recently used goes first. */
  readonly maxEntries?: number;
}

interface Entry {
  readonly store: StoreProfile | null;
  readonly expiresAt: number;
}

const HOST_TTL_MS = 30_000;
const HOST_NEGATIVE_TTL_MS = 10_000;
const HOST_STALE_MS = 5 * 60_000;
const MAX_ENTRIES = 10_000;

export class HostMap {
  readonly #lookup: HostLookup;
  readonly #now: () => number;
  readonly #ttlMs: number;
  readonly #negativeTtlMs: number;
  readonly #staleMs: number;
  readonly #maxEntries: number;
  /** In order of last use, the oldest first. */
  readonly #entries = new Map<string, Entry>();
  /** Raised whenever something is forgotten: an answer asked for before that is not kept. */
  #generation = 0;
  /** One lookup at a time per hostname, shared by the requests that wait for it. */
  readonly #pending = new Map<string, Promise<StoreProfile | null>>();

  constructor({
    lookup,
    now,
    ttlMs = HOST_TTL_MS,
    negativeTtlMs = HOST_NEGATIVE_TTL_MS,
    staleMs = HOST_STALE_MS,
    maxEntries = MAX_ENTRIES,
  }: HostMapOptions) {
    this.#lookup = lookup;
    this.#now = now;
    this.#ttlMs = ttlMs;
    this.#negativeTtlMs = negativeTtlMs;
    this.#staleMs = staleMs;
    this.#maxEntries = maxEntries;
  }

  /**
   * The store served at `hostname`, or `null` when there is none.
   *
   * @throws the lookup's error when the API did not answer and nothing usable is kept.
   */
  async resolve(hostname: string): Promise<StoreProfile | null> {
    const entry = this.#entries.get(hostname);
    if (entry !== undefined && this.#now() < entry.expiresAt) {
      this.#touch(hostname, entry);
      return entry.store;
    }
    const pending = this.#pending.get(hostname);
    if (pending !== undefined) return pending;
    const lookup = this.#refresh(hostname, entry).finally(() => this.#pending.delete(hostname));
    this.#pending.set(hostname, lookup);
    return lookup;
  }

  /**
   * Forgets what the invalidated `tags` name (P5.7.5): `store:<id>`, whatever its hostnames, and
   * `host:<hostname>`, also that no store was there.
   */
  forget(tags: readonly string[]): void {
    this.#generation += 1;
    const gone = new Set(tags);
    for (const [hostname, { store }] of this.#entries) {
      if (gone.has(`host:${hostname}`) || (store !== null && gone.has(`store:${store.id}`))) {
        this.#entries.delete(hostname);
      }
    }
  }

  /** Asks the API again about every hostname; what is kept serves only while it does not answer. */
  expireAll(): void {
    this.#generation += 1;
    const now = this.#now();
    for (const [hostname, entry] of this.#entries) {
      this.#entries.set(hostname, { ...entry, expiresAt: Math.min(entry.expiresAt, now) });
    }
  }

  async #refresh(hostname: string, previous: Entry | undefined): Promise<StoreProfile | null> {
    let store: StoreProfile | null;
    const generation = this.#generation;
    try {
      store = await this.#lookup(hostname);
    } catch (error) {
      if (
        previous?.store !== undefined &&
        previous.store !== null &&
        this.#now() < previous.expiresAt + this.#staleMs
      ) {
        return previous.store;
      }
      throw error;
    }
    if (generation !== this.#generation) return store;
    const ttl = store === null ? this.#negativeTtlMs : this.#ttlMs;
    this.#touch(hostname, { store, expiresAt: this.#now() + ttl });
    return store;
  }

  #touch(hostname: string, entry: Entry): void {
    this.#entries.delete(hostname);
    this.#entries.set(hostname, entry);
    if (this.#entries.size > this.#maxEntries) {
      const oldest = this.#entries.keys().next();
      if (oldest.done !== true) this.#entries.delete(oldest.value);
    }
  }
}
