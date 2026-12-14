import { manualClock } from '@sb/core';
import { describe, expect, it, vi } from 'vitest';

import { ExpiringCache } from './expiring-cache.ts';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('ExpiringCache', () => {
  it('loads a key once and serves it until it expires', async () => {
    const clock = manualClock('2026-12-08T10:00:00Z');
    const cache = new ExpiringCache<string, number>(clock, 60_000);
    const load = vi.fn(() => Promise.resolve(1));

    expect(await cache.get('a', load)).toBe(1);
    clock.advance(59_999);
    expect(await cache.get('a', load)).toBe(1);
    expect(load).toHaveBeenCalledTimes(1);

    clock.advance(1);
    expect(await cache.get('a', () => Promise.resolve(2))).toBe(2);
  });

  it('shares one load between concurrent readers of a key', async () => {
    const cache = new ExpiringCache<string, number>(manualClock('2026-12-08T10:00:00Z'), 60_000);
    const pending = deferred<number>();
    const load = vi.fn(() => pending.promise);

    const readers = [cache.get('a', load), cache.get('a', load)];
    pending.resolve(7);

    expect(await Promise.all(readers)).toEqual([7, 7]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('forgets a key or every key when invalidated', async () => {
    const cache = new ExpiringCache<string, number>(manualClock('2026-12-08T10:00:00Z'), 60_000);
    await cache.get('a', () => Promise.resolve(1));
    await cache.get('b', () => Promise.resolve(1));

    cache.delete('a');
    expect(await cache.get('a', () => Promise.resolve(2))).toBe(2);
    expect(await cache.get('b', () => Promise.resolve(2))).toBe(1);

    cache.clear();
    expect(await cache.get('b', () => Promise.resolve(3))).toBe(3);
  });

  it('does not keep a value whose load began before an invalidation', async () => {
    const cache = new ExpiringCache<string, number>(manualClock('2026-12-08T10:00:00Z'), 60_000);
    const stale = deferred<number>();
    const reading = cache.get('a', () => stale.promise);

    cache.delete('a');
    stale.resolve(1);

    expect(await reading).toBe(1);
    expect(await cache.get('a', () => Promise.resolve(2))).toBe(2);
  });

  it('keeps nothing when a load fails', async () => {
    const cache = new ExpiringCache<string, number>(manualClock('2026-12-08T10:00:00Z'), 60_000);

    await expect(cache.get('a', () => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect(await cache.get('a', () => Promise.resolve(2))).toBe(2);
  });

  it('drops the oldest entry beyond its capacity', async () => {
    const cache = new ExpiringCache<string, number>(manualClock('2026-12-08T10:00:00Z'), 60_000, 2);
    for (const key of ['a', 'b', 'c']) await cache.get(key, () => Promise.resolve(1));

    expect(await cache.get('a', () => Promise.resolve(2))).toBe(2);
    expect(await cache.get('c', () => Promise.resolve(2))).toBe(1);
  });

  it('shows what it has cached without loading, while it is fresh', async () => {
    const clock = manualClock('2026-12-08T10:00:00Z');
    const cache = new ExpiringCache<string, number>(clock, 60_000);

    expect(cache.peek('a')).toBeUndefined();
    await cache.get('a', () => Promise.resolve(1));
    expect(cache.peek('a')).toBe(1);
    clock.advance(60_000);
    expect(cache.peek('a')).toBeUndefined();
  });

  it('leaves out the values it is told not to keep', async () => {
    const cache = new ExpiringCache<string, number | null>(
      manualClock('2026-12-08T10:00:00Z'),
      60_000,
      10,
      (value) => value !== null,
    );

    expect(await cache.get('a', () => Promise.resolve(null))).toBeNull();
    expect(await cache.get('a', () => Promise.resolve(2))).toBe(2);
    expect(await cache.get('a', () => Promise.resolve(3))).toBe(2);
  });

  it('reads several keys, loading only the missing ones, in one load', async () => {
    const cache = new ExpiringCache<string, number>(manualClock('2026-12-08T10:00:00Z'), 60_000);
    await cache.get('a', () => Promise.resolve(1));
    const loadMany = vi.fn((keys: readonly string[]) =>
      Promise.resolve(new Map(keys.map((key) => [key, 2]))),
    );

    const values = await cache.getMany(['a', 'b', 'c'], loadMany);

    expect([...values]).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 2],
    ]);
    expect(loadMany).toHaveBeenCalledWith(['b', 'c']);
    expect(await cache.get('b', () => Promise.resolve(3))).toBe(2);
    await cache.getMany(['a', 'b'], loadMany);
    expect(loadMany).toHaveBeenCalledTimes(1);
  });

  it('fails a batch read when the load misses a key', async () => {
    const cache = new ExpiringCache<string, number>(manualClock('2026-12-08T10:00:00Z'), 60_000);

    await expect(cache.getMany(['a'], () => Promise.resolve(new Map()))).rejects.toThrow(/a/);
  });
});
