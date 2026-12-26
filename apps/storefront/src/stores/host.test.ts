import { describe, expect, it, vi } from 'vitest';

import { HostMap, type HostMapOptions, normalizeHost, type StoreProfile } from './host.ts';

describe('normalizeHost', () => {
  it('lowercases and drops the port and a trailing dot', () => {
    expect(normalizeHost('Shop.Stores.Localhost:3000')).toBe('shop.stores.localhost');
    expect(normalizeHost('example.com.')).toBe('example.com');
    expect(normalizeHost(' www.example.com ')).toBe('www.example.com');
    expect(normalizeHost('xn--bcher-kva.example')).toBe('xn--bcher-kva.example');
  });

  it('rejects anything that is not a plain hostname', () => {
    for (const host of [
      null,
      '',
      '[::1]:3000',
      'evil.example/path',
      'a b.example',
      'user@example.com',
      'example..com',
      'example.com:99999x',
      `${'a'.repeat(250)}.com`,
    ]) {
      expect(normalizeHost(host), String(host)).toBeNull();
    }
  });
});

function profile(id: string, primaryDomain = `${id}.stores.localhost`): StoreProfile {
  return {
    id,
    handle: id,
    name: id,
    status: 'active',
    countryCode: 'US',
    currencyCode: 'USD',
    defaultLocale: 'en',
    timezone: 'UTC',
    primaryDomain,
    theme: null,
    customerAccounts: true,
  };
}

function mapWith(lookup: HostMapOptions['lookup'], options: Partial<HostMapOptions> = {}) {
  let now = 0;
  const map = new HostMap({ lookup, now: () => now, ...options });
  return {
    map,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('HostMap', () => {
  it('keeps a store for its time, then asks again', async () => {
    const lookup = vi.fn((hostname: string) =>
      Promise.resolve(profile(hostname.split('.')[0] ?? '')),
    );
    const { map, advance } = mapWith(lookup, { ttlMs: 1_000 });

    expect((await map.resolve('lamps.stores.localhost'))?.id).toBe('lamps');
    advance(999);
    await map.resolve('lamps.stores.localhost');
    expect(lookup).toHaveBeenCalledTimes(1);

    advance(1);
    await map.resolve('lamps.stores.localhost');
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('keeps that no store is at a hostname, for a shorter time', async () => {
    const lookup = vi.fn(() => Promise.resolve(null));
    const { map, advance } = mapWith(lookup, { ttlMs: 10_000, negativeTtlMs: 500 });

    expect(await map.resolve('nobody.example')).toBeNull();
    advance(499);
    expect(await map.resolve('nobody.example')).toBeNull();
    expect(lookup).toHaveBeenCalledTimes(1);

    advance(1);
    await map.resolve('nobody.example');
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('asks once for many requests that arrive together', async () => {
    let answer: (store: StoreProfile) => void = () => undefined;
    const lookup = vi.fn(
      () =>
        new Promise<StoreProfile>((resolve) => {
          answer = resolve;
        }),
    );
    const { map } = mapWith(lookup);

    const waiting = Array.from({ length: 5 }, () => map.resolve('lamps.stores.localhost'));
    answer(profile('lamps'));

    expect((await Promise.all(waiting)).map((store) => store?.id)).toEqual(Array(5).fill('lamps'));
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('serves a store past its time while the API does not answer, then gives up', async () => {
    const lookup = vi
      .fn<HostMapOptions['lookup']>()
      .mockResolvedValueOnce(profile('lamps'))
      .mockRejectedValue(new Error('API down'));
    const { map, advance } = mapWith(lookup, { ttlMs: 1_000, staleMs: 5_000 });

    await map.resolve('lamps.stores.localhost');
    advance(5_999);
    expect((await map.resolve('lamps.stores.localhost'))?.id).toBe('lamps');

    advance(1);
    await expect(map.resolve('lamps.stores.localhost')).rejects.toThrow('API down');
  });

  it('never serves a kept "no store" while the API does not answer', async () => {
    const lookup = vi
      .fn<HostMapOptions['lookup']>()
      .mockResolvedValueOnce(null)
      .mockRejectedValue(new Error('API down'));
    const { map, advance } = mapWith(lookup, { negativeTtlMs: 100 });

    await map.resolve('nobody.example');
    advance(100);
    await expect(map.resolve('nobody.example')).rejects.toThrow('API down');
  });

  it('asks again after a failure, rather than keeping it', async () => {
    const lookup = vi
      .fn<HostMapOptions['lookup']>()
      .mockRejectedValueOnce(new Error('API down'))
      .mockResolvedValue(profile('lamps'));
    const { map } = mapWith(lookup);

    await expect(map.resolve('lamps.stores.localhost')).rejects.toThrow('API down');
    expect((await map.resolve('lamps.stores.localhost'))?.id).toBe('lamps');
  });

  it('keeps at most its number of hostnames, dropping the least recently used', async () => {
    const lookup = vi.fn((hostname: string) => Promise.resolve(profile(hostname)));
    const { map } = mapWith(lookup, { maxEntries: 2 });

    await map.resolve('a.example');
    await map.resolve('b.example');
    await map.resolve('a.example');
    await map.resolve('c.example');
    expect(lookup).toHaveBeenCalledTimes(3);

    await map.resolve('a.example');
    expect(lookup).toHaveBeenCalledTimes(3);
    await map.resolve('b.example');
    expect(lookup).toHaveBeenCalledTimes(4);
  });

  it('forgets a store, and a hostname without one, once they changed (P5.7.5)', async () => {
    const lookup = vi.fn((hostname: string) =>
      Promise.resolve(hostname === 'free.test' ? null : profile(`store_${hostname}`)),
    );
    const hosts = new HostMap({ lookup, now: () => 0 });
    const all = () => Promise.all(['a.test', 'b.test', 'free.test'].map((h) => hosts.resolve(h)));
    await all();
    hosts.forget(['store:store_a.test', 'host:free.test', 'product:x']);
    await all();
    expect(lookup.mock.calls.map(([hostname]) => hostname)).toEqual([
      'a.test',
      'b.test',
      'free.test',
      'a.test',
      'free.test',
    ]);
  });

  it('keeps no answer that was asked for before a change', async () => {
    let answer: (store: null) => void = () => undefined;
    const lookup = vi.fn(
      () =>
        new Promise<null>((resolve) => {
          answer = resolve;
        }),
    );
    const hosts = new HostMap({ lookup, now: () => 0 });
    const first = hosts.resolve('new.test');
    hosts.forget(['host:new.test']);
    answer(null);
    expect(await first).toBeNull();
    const second = hosts.resolve('new.test');
    answer(null);
    await second;
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('asks again about every hostname after an outage, but serves while the API is away', async () => {
    const lookup = vi.fn(() => Promise.resolve(profile('a')));
    const hosts = new HostMap({ lookup, now: () => 0 });
    await hosts.resolve('a.test');
    hosts.expireAll();
    lookup.mockRejectedValueOnce(new Error('away'));
    expect(await hosts.resolve('a.test')).toEqual(profile('a'));
    await hosts.resolve('a.test');
    expect(lookup).toHaveBeenCalledTimes(3);
  });
});
