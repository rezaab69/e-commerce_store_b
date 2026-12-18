// The storefront's shared cache of Storefront API answers (storefront §8; system architecture §9;
// P3.9.1, P3.9.5): one Valkey for every instance, so an invalidation reaches all of them at once.
//
// An answer is kept with the tags the API named (`X-Cache-Tags`) and the moment, by Valkey's clock,
// the instance looked it up before asking the API. It is served without asking while it was looked
// up after every one of its tags was last invalidated (the worker marks tags on domain events) and
// it is fresh: what tags cover (`no-cache`) for five minutes as a backstop, lists (`max-age=N`) for
// N seconds. Past that it is asked again with `If-None-Match`, which usually costs a `304`.
//
// Stampedes: an instance asks the API once for concurrent requests of the same answer, and across
// instances one holds a short lock while the others wait for its answer, or serve the answer it
// replaces when only the backstop ran out. While Valkey is unreachable the instance falls back to
// its own cache (`http-cache.ts`), which never serves what tags cover without asking.
import type { IdGenerator } from '@sb/core';

import { freshnessOf, type HttpCache, KEPT_HEADERS } from './http-cache.ts';

/** An answer as Valkey keeps it; moments in microseconds of Valkey's clock. */
export interface StoredAnswer {
  readonly body: string;
  readonly headers: readonly (readonly [string, string])[];
  readonly etag: string | null;
  readonly tags: readonly string[];
  /** When the instance that kept it looked it up, before it asked the API. */
  readonly storedAt: number;
  /** Until when it may be served without asking, its tags permitting. */
  readonly freshUntil: number;
}

export interface Lookup {
  readonly entry: StoredAnswer | null;
  /** The latest invalidation among the entry's tags; 0 when none was invalidated. */
  readonly invalidatedAt: number;
  /** Valkey's clock now. */
  readonly now: number;
}

/** What the cache needs of Valkey (`valkey-backend.ts`). */
export interface SharedCacheBackend {
  lookup(key: string): Promise<Lookup>;
  store(key: string, entry: StoredAnswer): Promise<void>;
  remove(key: string): Promise<void>;
  /** Whether this caller now holds the lock of `key`, for `ms` at most. */
  lock(key: string, token: string, ms: number): Promise<boolean>;
  unlock(key: string, token: string): Promise<void>;
}

/**
 * How a lookup ended: `hit` served from Valkey; `revalidated` served after a `304`; `stale` served
 * past its backstop while another instance refreshes it; `miss` asked the API for the body;
 * `bypass` Valkey was unreachable.
 */
export type CacheResult = 'hit' | 'revalidated' | 'stale' | 'miss' | 'bypass';

export interface SharedHttpCacheOptions {
  readonly backend: SharedCacheBackend;
  /** The instance's own cache, while Valkey is unreachable. */
  readonly fallback: HttpCache;
  /** Counts each lookup's result, by store (the hit-ratio metric). */
  readonly onResult?: (result: CacheResult, storeId: string | null) => void;
  /** Reports Valkey failing; the request is answered all the same. */
  readonly onBackendFailure?: (error: unknown) => void;
  /** How long what tags cover is served without asking, in seconds: the backstop. */
  readonly taggedFreshSeconds?: number;
  /** How long one instance may hold the lock of an answer it is asking for. */
  readonly lockMs?: number;
  /** How long another instance waits for that answer before it asks itself. */
  readonly waitMs?: number;
  readonly pollMs?: number;
  readonly maxBodyLength?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  /** The tokens of locks: unique, so an instance releases only its own lock. */
  readonly ids: IdGenerator;
}

/** An answer read whole, so every request that shares it gets a response of its own. */
interface Answer {
  readonly status: number;
  readonly headers: readonly (readonly [string, string])[];
  readonly body: string | null;
}

const MICROS_PER_SECOND = 1_000_000;

export class SharedHttpCache {
  readonly #backend: SharedCacheBackend;
  readonly #fallback: HttpCache;
  readonly #onResult: (result: CacheResult, storeId: string | null) => void;
  readonly #onBackendFailure: (error: unknown) => void;
  readonly #taggedFreshSeconds: number;
  readonly #lockMs: number;
  readonly #polls: number;
  readonly #pollMs: number;
  readonly #maxBodyLength: number;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #ids: IdGenerator;
  readonly #inFlight = new Map<string, Promise<Answer>>();

  constructor({
    backend,
    fallback,
    onResult = () => undefined,
    onBackendFailure = () => undefined,
    taggedFreshSeconds = 300,
    lockMs = 3_000,
    waitMs = 1_000,
    pollMs = 50,
    maxBodyLength = 1_000_000,
    sleep = (ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }),
    ids,
  }: SharedHttpCacheOptions) {
    this.#backend = backend;
    this.#fallback = fallback;
    this.#onResult = onResult;
    this.#onBackendFailure = onBackendFailure;
    this.#taggedFreshSeconds = taggedFreshSeconds;
    this.#lockMs = lockMs;
    this.#polls = Math.ceil(waitMs / pollMs);
    this.#pollMs = pollMs;
    this.#maxBodyLength = maxBodyLength;
    this.#sleep = sleep;
    this.#ids = ids;
  }

  /**
   * The answer to a `GET` kept under `key`, or what `send` brings; `send` receives the headers to
   * add (`If-None-Match`). The key names everything the answer depends on: the store and the URL.
   */
  async get(
    key: string,
    send: (headers: Headers) => Promise<Response>,
    storeId: string | null = null,
  ): Promise<Response> {
    let pending = this.#inFlight.get(key);
    if (pending === undefined) {
      pending = this.#load(key, send, storeId).finally(() => {
        this.#inFlight.delete(key);
      });
      this.#inFlight.set(key, pending);
    }
    return responseOf(await pending);
  }

  async #load(
    key: string,
    send: (headers: Headers) => Promise<Response>,
    storeId: string | null,
  ): Promise<Answer> {
    let looked: Lookup;
    try {
      looked = await this.#backend.lookup(key);
    } catch (error) {
      this.#onBackendFailure(error);
      this.#onResult('bypass', storeId);
      return readAnswer(await this.#fallback.get(key, send));
    }
    const { entry, invalidatedAt, now } = looked;
    const current = entry !== null && entry.storedAt > invalidatedAt;
    if (current && now < entry.freshUntil) {
      this.#onResult('hit', storeId);
      return keptAnswer(entry);
    }

    const token = this.#ids.next();
    const locked = await this.#backend.lock(key, token, this.#lockMs).catch((error: unknown) => {
      this.#onBackendFailure(error);
      return null;
    });
    if (locked === false) {
      // Only the backstop ran out: what it replaces is as good while another instance asks.
      if (current) {
        this.#onResult('stale', storeId);
        return keptAnswer(entry);
      }
      const awaited = await this.#awaitOther(key);
      if (awaited !== null) {
        this.#onResult('hit', storeId);
        return keptAnswer(awaited);
      }
    }
    try {
      return await this.#ask(key, send, entry, now, storeId);
    } finally {
      if (locked === true) {
        await this.#backend.unlock(key, token).catch((error: unknown) => {
          this.#onBackendFailure(error);
        });
      }
    }
  }

  /** The answer another instance is asking for, once it kept it; null when it took too long. */
  async #awaitOther(key: string): Promise<StoredAnswer | null> {
    for (let poll = 0; poll < this.#polls; poll += 1) {
      await this.#sleep(this.#pollMs);
      const { entry, invalidatedAt, now } = await this.#backend.lookup(key).catch(() => ({
        entry: null,
        invalidatedAt: 0,
        now: 0,
      }));
      if (entry !== null && entry.storedAt > invalidatedAt && now < entry.freshUntil) return entry;
    }
    return null;
  }

  /** Asks the API, conditionally when something is kept, and keeps what it may. */
  async #ask(
    key: string,
    send: (headers: Headers) => Promise<Response>,
    entry: StoredAnswer | null,
    lookedUpAt: number,
    storeId: string | null,
  ): Promise<Answer> {
    const conditional = new Headers();
    if (entry?.etag !== undefined && entry.etag !== null) {
      conditional.set('if-none-match', entry.etag);
    }
    const response = await send(conditional);

    if (response.status === 304 && entry !== null) {
      const seconds = this.#freshness(response.headers.get('cache-control'), entry.tags);
      await (seconds === null
        ? this.#remove(key)
        : this.#store(key, {
            ...entry,
            storedAt: lookedUpAt,
            freshUntil: until(lookedUpAt, seconds),
          }));
      this.#onResult('revalidated', storeId);
      return keptAnswer(entry);
    }

    const answer = await readAnswer(response);
    this.#onResult('miss', storeId);
    const tags = tagsOf(response.headers.get('x-cache-tags'));
    const seconds = this.#freshness(response.headers.get('cache-control'), tags);
    if (
      response.status !== 200 ||
      seconds === null ||
      answer.body === null ||
      answer.body.length > this.#maxBodyLength
    ) {
      if (entry !== null) await this.#remove(key);
      return answer;
    }
    await this.#store(key, {
      body: answer.body,
      headers: answer.headers,
      etag: response.headers.get('etag'),
      tags,
      storedAt: lookedUpAt,
      freshUntil: until(lookedUpAt, seconds),
    });
    return answer;
  }

  /** Seconds without asking; `null` when the answer may not be kept. */
  #freshness(cacheControl: string | null, tags: readonly string[]): number | null {
    const seconds = freshnessOf(cacheControl);
    if (seconds !== 0) return seconds;
    // What tags cover changes only with an invalidation, which drops it; untagged, ask each time.
    return tags.length > 0 ? this.#taggedFreshSeconds : 0;
  }

  async #store(key: string, entry: StoredAnswer): Promise<void> {
    await this.#backend.store(key, entry).catch((error: unknown) => {
      this.#onBackendFailure(error);
    });
  }

  async #remove(key: string): Promise<void> {
    await this.#backend.remove(key).catch((error: unknown) => {
      this.#onBackendFailure(error);
    });
  }
}

function until(from: number, seconds: number): number {
  return from + seconds * MICROS_PER_SECOND;
}

function tagsOf(header: string | null): string[] {
  return (header ?? '')
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag !== '');
}

function keptHeaders(response: Response): [string, string][] {
  return KEPT_HEADERS.flatMap((name) => {
    const value = response.headers.get(name);
    return value === null ? [] : [[name, value] as [string, string]];
  });
}

function answerOf(response: Response, body: string | null): Answer {
  return { status: response.status, headers: keptHeaders(response), body };
}

/** A response read whole. */
async function readAnswer(response: Response): Promise<Answer> {
  const body = await response.text();
  return answerOf(response, response.status === 304 ? null : body);
}

function keptAnswer(entry: StoredAnswer): Answer {
  return { status: 200, headers: entry.headers, body: entry.body };
}

function responseOf({ status, headers, body }: Answer): Response {
  return new Response(body, {
    status,
    headers: headers.map(([name, value]): [string, string] => [name, value]),
  });
}
