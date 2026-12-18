// The storefront's cache of Storefront API answers (storefront §8; API design §10.3), in each
// process. It follows what each answer says: `no-store` is never kept; `max-age=N` is served
// without asking for N seconds; `no-cache` (what an answer's cache tags cover) is kept and asked
// again with `If-None-Match`, which the API answers `304` without a body when nothing changed.
// So it never serves anything stale. P3-WP9 makes the cache shared and lets tag invalidation serve
// `no-cache` answers without asking.

/** The headers of an answer the cache keeps and gives back. */
export const KEPT_HEADERS = [
  'content-type',
  'etag',
  'cache-control',
  'x-cache-tags',
  'x-request-id',
];

interface Entry {
  readonly body: string;
  readonly headers: readonly (readonly [string, string])[];
  readonly etag: string | null;
  readonly freshUntil: number;
}

/** How long an answer may be served without asking, in seconds; `null` when it may not be kept. */
export function freshnessOf(cacheControl: string | null): number | null {
  const directives = (cacheControl ?? '')
    .toLowerCase()
    .split(',')
    .map((directive) => directive.trim());
  if (directives.includes('no-store')) return null;
  if (directives.includes('no-cache')) return 0;
  const maxAge = directives.find((directive) => directive.startsWith('max-age='));
  const seconds = Number(maxAge?.slice('max-age='.length));
  return Number.isInteger(seconds) && seconds >= 0 ? seconds : 0;
}

export interface HttpCacheOptions {
  /** Milliseconds on a monotonic clock. */
  readonly now: () => number;
  /** The most answers kept; the least recently used goes first. */
  readonly maxEntries?: number;
  /** Larger answers are not kept. */
  readonly maxBodyLength?: number;
}

export class HttpCache {
  readonly #now: () => number;
  readonly #maxEntries: number;
  readonly #maxBodyLength: number;
  readonly #entries = new Map<string, Entry>();

  constructor({ now, maxEntries = 5_000, maxBodyLength = 1_000_000 }: HttpCacheOptions) {
    this.#now = now;
    this.#maxEntries = maxEntries;
    this.#maxBodyLength = maxBodyLength;
  }

  /**
   * The answer to a `GET` kept under `key`, or what `send` brings; `send` receives the headers to
   * add (`If-None-Match`). The key names everything the answer depends on: the store and the URL.
   */
  async get(key: string, send: (headers: Headers) => Promise<Response>): Promise<Response> {
    const entry = this.#entries.get(key);
    if (entry !== undefined && this.#now() < entry.freshUntil) {
      this.#keep(key, entry);
      return responseOf(entry);
    }
    const conditional = new Headers();
    if (entry?.etag !== undefined && entry.etag !== null)
      conditional.set('if-none-match', entry.etag);
    const response = await send(conditional);

    if (response.status === 304 && entry !== undefined) {
      const seconds = freshnessOf(response.headers.get('cache-control'));
      if (seconds === null) {
        this.#entries.delete(key);
      } else {
        this.#keep(key, { ...entry, freshUntil: this.#now() + seconds * 1_000 });
      }
      return responseOf(entry);
    }
    const seconds = freshnessOf(response.headers.get('cache-control'));
    if (response.status !== 200 || seconds === null) {
      this.#entries.delete(key);
      return response;
    }
    const body = await response.text();
    const kept: Entry = {
      body,
      headers: KEPT_HEADERS.flatMap((name) => {
        const value = response.headers.get(name);
        return value === null ? [] : [[name, value] as const];
      }),
      etag: response.headers.get('etag'),
      freshUntil: this.#now() + seconds * 1_000,
    };
    if (body.length <= this.#maxBodyLength) this.#keep(key, kept);
    else this.#entries.delete(key);
    return responseOf(kept);
  }

  #keep(key: string, entry: Entry): void {
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    if (this.#entries.size > this.#maxEntries) {
      const oldest = this.#entries.keys().next();
      if (oldest.done !== true) this.#entries.delete(oldest.value);
    }
  }
}

function responseOf(entry: Entry): Response {
  return new Response(entry.body, {
    status: 200,
    headers: entry.headers.map(([name, value]): [string, string] => [name, value]),
  });
}
