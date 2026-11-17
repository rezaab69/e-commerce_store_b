import { describe, expect, it, vi } from 'vitest';

import { matchHost, normalizeHost, resolveStore, type StoreLookup } from './host.ts';

const STORES = 'stores.localhost';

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

describe('matchHost', () => {
  it("recognizes a store's default address", () => {
    expect(matchHost('lamps.stores.localhost:3000', STORES)).toEqual({
      kind: 'store-subdomain',
      hostname: 'lamps.stores.localhost',
      handle: 'lamps',
    });
  });

  it('treats every other hostname as a possible custom domain', () => {
    for (const host of [
      'shop.example.com',
      'stores.localhost',
      'a.b.stores.localhost',
      'evilstores.localhost',
      '-lamps.stores.localhost',
    ]) {
      expect(matchHost(host, STORES), host).toEqual({
        kind: 'custom-domain',
        hostname: normalizeHost(host),
      });
    }
  });

  it('marks a missing or malformed host as invalid', () => {
    expect(matchHost(null, STORES)).toEqual({ kind: 'invalid' });
    expect(matchHost('[::1]', STORES)).toEqual({ kind: 'invalid' });
  });
});

describe('resolveStore', () => {
  it('finds no store until stores exist', () => {
    expect(resolveStore('lamps.stores.localhost', STORES)).toBeNull();
    expect(resolveStore('shop.example.com', STORES)).toBeNull();
    expect(resolveStore(null, STORES)).toBeNull();
  });

  it('asks the lookup for valid hosts only', () => {
    const lookup = vi.fn<StoreLookup>(() => ({ storeId: 'sto_1' }));
    expect(resolveStore('lamps.stores.localhost', STORES, lookup)).toEqual({ storeId: 'sto_1' });
    expect(lookup).toHaveBeenCalledWith({
      kind: 'store-subdomain',
      hostname: 'lamps.stores.localhost',
      handle: 'lamps',
    });
    expect(resolveStore('not a host', STORES, lookup)).toBeNull();
    expect(lookup).toHaveBeenCalledTimes(1);
  });
});
