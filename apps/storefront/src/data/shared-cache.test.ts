import { createUuidV7Generator } from '@sb/core';
import { describe, expect, it, vi } from 'vitest';

import { HttpCache } from './http-cache.ts';
import {
  type CacheResult,
  type Lookup,
  type SharedCacheBackend,
  SharedHttpCache,
  type StoredAnswer,
} from './shared-cache.ts';

function answer(body: unknown, headers: Record<string, string>, status = 200): Response {
  return new Response(status === 304 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

const TAGGED = {
  'cache-control': 'private, no-cache',
  etag: 'W/"1"',
  'x-cache-tags': 'store:s1,product:p1',
};

/** Valkey as the cache sees it: answers, tag invalidations and a clock, in microseconds. */
class MemoryBackend implements SharedCacheBackend {
  now = 1_000_000;
  readonly entries = new Map<string, StoredAnswer>();
  readonly tags = new Map<string, number>();
  readonly locks = new Map<string, string>();
  failing: Error | null = null;
  lookups = 0;

  advance(ms: number): void {
    this.now += ms * 1_000;
  }

  invalidate(tag: string): void {
    this.now += 1;
    this.tags.set(tag, this.now);
  }

  lookup(key: string): Promise<Lookup> {
    this.lookups += 1;
    if (this.failing !== null) return Promise.reject(this.failing);
    const entry = this.entries.get(key) ?? null;
    const invalidatedAt = Math.max(0, ...(entry?.tags ?? []).map((tag) => this.tags.get(tag) ?? 0));
    // Time moves on between two lookups, as Valkey's clock does.
    this.now += 1;
    return Promise.resolve({ entry, invalidatedAt, now: this.now });
  }

  store(key: string, entry: StoredAnswer): Promise<void> {
    if (this.failing !== null) return Promise.reject(this.failing);
    this.entries.set(key, entry);
    return Promise.resolve();
  }

  remove(key: string): Promise<void> {
    this.entries.delete(key);
    return Promise.resolve();
  }

  lock(key: string, token: string): Promise<boolean> {
    if (this.locks.has(key)) return Promise.resolve(false);
    this.locks.set(key, token);
    return Promise.resolve(true);
  }

  unlock(key: string, token: string): Promise<void> {
    if (this.locks.get(key) === token) this.locks.delete(key);
    return Promise.resolve();
  }
}

function setup(options: { maxBodyLength?: number } = {}) {
  const backend = new MemoryBackend();
  const results: [CacheResult, string | null][] = [];
  const failures: unknown[] = [];
  const cache = new SharedHttpCache({
    backend,
    fallback: new HttpCache({ now: () => backend.now / 1_000 }),
    onResult: (result, storeId) => results.push([result, storeId]),
    onBackendFailure: (error) => failures.push(error),
    ids: createUuidV7Generator(),
    sleep: () => {
      backend.advance(50);
      return Promise.resolve();
    },
    ...options,
  });
  return { backend, cache, results, failures };
}

type Send = (headers: Headers) => Promise<Response>;

/** A new response on every call: a body is read once. */
const always = (make: () => Response) => vi.fn<Send>(() => Promise.resolve(make()));

describe('SharedHttpCache', () => {
  it('serves a tagged answer without asking, until one of its tags is invalidated', async () => {
    const { backend, cache, results } = setup();
    const send = vi
      .fn<Send>()
      .mockResolvedValueOnce(answer({ price: 100 }, TAGGED))
      .mockResolvedValueOnce(answer({ price: 120 }, { ...TAGGED, etag: 'W/"2"' }));

    expect(await (await cache.get('k', send, 's1')).json()).toEqual({ price: 100 });
    backend.advance(60_000);
    expect(await (await cache.get('k', send, 's1')).json()).toEqual({ price: 100 });
    expect(send).toHaveBeenCalledTimes(1);

    backend.invalidate('product:p1');
    const after = await cache.get('k', send, 's1');

    expect(await after.json()).toEqual({ price: 120 });
    expect(send.mock.calls[1]?.[0].get('if-none-match')).toBe('W/"1"');
    expect(results).toEqual([
      ['miss', 's1'],
      ['hit', 's1'],
      ['miss', 's1'],
    ]);
  });

  it('ignores an invalidation of a tag the answer does not carry', async () => {
    const { backend, cache } = setup();
    const send = always(() => answer({ price: 100 }, TAGGED));

    await cache.get('k', send, 's1');
    backend.invalidate('product:p2');
    await cache.get('k', send, 's1');

    expect(send).toHaveBeenCalledTimes(1);
  });

  it('keeps an answer kept before an invalidation that arrived while the API answered stale', async () => {
    const { backend, cache } = setup();
    const send = vi
      .fn<Send>()
      .mockImplementationOnce(() => {
        // The product changes after the lookup, while the API is still answering.
        backend.invalidate('product:p1');
        return Promise.resolve(answer({ price: 100 }, TAGGED));
      })
      .mockResolvedValueOnce(answer({ price: 120 }, { ...TAGGED, etag: 'W/"2"' }));

    await cache.get('k', send, 's1');
    const next = await cache.get('k', send, 's1');

    expect(await next.json()).toEqual({ price: 120 });
  });

  it('asks again after five minutes as a backstop, and keeps the body on 304', async () => {
    const { backend, cache, results } = setup();
    const send = vi
      .fn<Send>()
      .mockResolvedValueOnce(answer({ price: 100 }, TAGGED))
      .mockResolvedValueOnce(answer(null, { 'cache-control': 'private, no-cache' }, 304));

    await cache.get('k', send, 's1');
    backend.advance(300_001);
    const again = await cache.get('k', send, 's1');

    expect(await again.json()).toEqual({ price: 100 });
    expect(again.headers.get('x-cache-tags')).toBe('store:s1,product:p1');
    expect(send.mock.calls[1]?.[0].get('if-none-match')).toBe('W/"1"');
    expect(results.at(-1)).toEqual(['revalidated', 's1']);
    await cache.get('k', send, 's1');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('serves a brief answer for its max-age, and an untagged one never without asking', async () => {
    const { backend, cache } = setup();
    const brief = always(() =>
      answer([1], { 'cache-control': 'private, max-age=30', etag: 'W/"b"' }),
    );
    const untagged = always(() =>
      answer([1], { 'cache-control': 'private, no-cache', etag: 'W/"u"' }),
    );

    await cache.get('brief', brief, 's1');
    await cache.get('untagged', untagged, 's1');
    backend.advance(29_000);
    await cache.get('brief', brief, 's1');
    await cache.get('untagged', untagged, 's1');
    expect(brief).toHaveBeenCalledTimes(1);
    expect(untagged).toHaveBeenCalledTimes(2);

    backend.advance(1_001);
    await cache.get('brief', brief, 's1');
    expect(brief).toHaveBeenCalledTimes(2);
  });

  it('never keeps a no-store answer, an error or an oversized body', async () => {
    const { backend, cache } = setup({ maxBodyLength: 20 });
    const draft = always(() => answer({ a: 1 }, { 'cache-control': 'no-store' }));
    const missing = always(() => answer({ status: 404 }, TAGGED, 404));
    const large = always(() => answer({ text: 'x'.repeat(40) }, TAGGED));

    for (const [key, send] of [
      ['draft', draft],
      ['missing', missing],
      ['large', large],
    ] as const) {
      const first = await cache.get(key, send, 's1');
      await cache.get(key, send, 's1');
      expect(send).toHaveBeenCalledTimes(2);
      expect(backend.entries.has(key)).toBe(false);
      expect(first.status).toBe(key === 'missing' ? 404 : 200);
    }
  });

  it('drops what it kept once the API answers with something it may not keep', async () => {
    const { backend, cache } = setup();
    const send = vi
      .fn<Send>()
      .mockResolvedValueOnce(answer({ price: 100 }, TAGGED))
      .mockResolvedValueOnce(answer({ status: 404 }, { 'cache-control': 'no-store' }, 404));

    await cache.get('k', send, 's1');
    backend.invalidate('product:p1');
    const gone = await cache.get('k', send, 's1');

    expect(gone.status).toBe(404);
    expect(backend.entries.has('k')).toBe(false);
  });

  it('asks the API once for concurrent requests of one instance', async () => {
    const { cache } = setup();
    let release: (response: Response) => void = () => undefined;
    const send = vi.fn<Send>(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );

    const both = Promise.all([cache.get('k', send, 's1'), cache.get('k', send, 's1')]);
    await vi.waitFor(() => {
      expect(send).toHaveBeenCalledTimes(1);
    });
    release(answer({ price: 100 }, TAGGED));
    const [first, second] = await both;

    expect(await first.json()).toEqual({ price: 100 });
    expect(await second.json()).toEqual({ price: 100 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('waits for the instance that is asking, rather than asking too', async () => {
    const { backend, cache, results } = setup();
    // Another instance holds the lock and will have stored the answer by the next lookup.
    backend.locks.set('k', 'other');
    const original = backend.lookup.bind(backend);
    let calls = 0;
    vi.spyOn(backend, 'lookup').mockImplementation(async (key) => {
      calls += 1;
      if (calls === 2) {
        backend.entries.set(key, {
          body: '{"price":100}',
          headers: [['content-type', 'application/json']],
          etag: 'W/"1"',
          tags: ['store:s1', 'product:p1'],
          storedAt: backend.now,
          freshUntil: backend.now + 300_000_000,
        });
      }
      return original(key);
    });
    const send = vi.fn<Send>();

    const waited = await cache.get('k', send, 's1');

    expect(await waited.json()).toEqual({ price: 100 });
    expect(send).not.toHaveBeenCalled();
    expect(results).toEqual([['hit', 's1']]);
  });

  it('asks itself when the instance holding the lock does not answer in time', async () => {
    const { backend, cache } = setup();
    backend.locks.set('k', 'other');
    const send = always(() => answer({ price: 100 }, TAGGED));

    const response = await cache.get('k', send, 's1');

    expect(await response.json()).toEqual({ price: 100 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(backend.lookups).toBeGreaterThan(10);
  });

  it('serves an answer past its backstop while another instance refreshes it', async () => {
    const { backend, cache, results } = setup();
    const send = always(() => answer({ price: 100 }, TAGGED));
    await cache.get('k', send, 's1');
    backend.advance(300_001);
    backend.locks.set('k', 'other');

    const response = await cache.get('k', send, 's1');

    expect(await response.json()).toEqual({ price: 100 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(results.at(-1)).toEqual(['stale', 's1']);
  });

  it('releases its lock once it has the answer, even when asking failed', async () => {
    const { backend, cache } = setup();
    const send = vi.fn<Send>().mockRejectedValue(new TypeError('fetch failed'));

    await expect(cache.get('k', send, 's1')).rejects.toThrow('fetch failed');

    expect(backend.locks.size).toBe(0);
  });

  it('falls back to the instance’s own cache while Valkey is unreachable', async () => {
    const { backend, cache, results, failures } = setup();
    backend.failing = new Error('Connection is closed.');
    const send = vi
      .fn<Send>()
      .mockResolvedValueOnce(answer({ price: 100 }, TAGGED))
      .mockResolvedValueOnce(answer(null, { 'cache-control': 'private, no-cache' }, 304));

    expect(await (await cache.get('k', send, 's1')).json()).toEqual({ price: 100 });
    expect(await (await cache.get('k', send, 's1')).json()).toEqual({ price: 100 });

    // The instance's own cache never serves without asking what tags cover.
    expect(send.mock.calls[1]?.[0].get('if-none-match')).toBe('W/"1"');
    expect(results).toEqual([
      ['bypass', 's1'],
      ['bypass', 's1'],
    ]);
    expect(failures).toHaveLength(2);
  });

  it('answers even when keeping the answer fails', async () => {
    const { backend, cache, failures } = setup();
    vi.spyOn(backend, 'store').mockRejectedValue(new Error('OOM command not allowed'));
    const send = always(() => answer({ price: 100 }, TAGGED));

    expect(await (await cache.get('k', send, 's1')).json()).toEqual({ price: 100 });
    expect(failures).toHaveLength(1);
  });
});
