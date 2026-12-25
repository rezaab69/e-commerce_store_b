import type { StorefrontClient } from '@sb/theme-sdk';
import { describe, expect, it, vi } from 'vitest';

import { sharingReads } from './shared-reads.ts';

const lamp = { id: 'prd_01', handle: 'brass-lamp', title: 'Brass lamp' };

function clientWith(
  get: (reference: unknown) => Promise<unknown>,
  list: (ids: readonly string[]) => Promise<unknown> = vi.fn(),
) {
  const client = {
    products: { get, list, recommendations: vi.fn() },
    collections: { get: vi.fn(), list: vi.fn(), all: vi.fn(), products: vi.fn(), listing: vi.fn() },
    pages: { get: vi.fn(), list: vi.fn() },
    blogs: { get: vi.fn(), all: vi.fn(), articles: vi.fn(), article: vi.fn() },
    menus: { get: vi.fn() },
    search: { products: vi.fn() },
  };
  return client as unknown as StorefrontClient;
}

describe('sharingReads', () => {
  it('reads a product once, by its handle and then by its identifier', async () => {
    const get = vi.fn(() => Promise.resolve(lamp));
    const client = sharingReads(clientWith(get));
    await expect(client.products.get({ handle: 'Brass-Lamp' })).resolves.toBe(lamp);
    await expect(client.products.get({ handle: 'brass-lamp' })).resolves.toBe(lamp);
    await expect(client.products.get({ id: 'prd_01' })).resolves.toBe(lamp);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('shares a read still under way', async () => {
    const get = vi.fn(() => Promise.resolve(lamp));
    const client = sharingReads(clientWith(get));
    await Promise.all([
      client.products.get({ id: 'prd_01' }),
      client.products.get({ id: 'prd_01' }),
    ]);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('keeps that nothing is there, under what was asked', async () => {
    const get = vi.fn(() => Promise.resolve(null));
    const client = sharingReads(clientWith(get));
    await client.products.get({ handle: 'gone' });
    await client.products.get({ handle: 'gone' });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('asks again after a read that failed', async () => {
    const get = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new Error('unreachable'))
      .mockResolvedValue(lamp);
    const client = sharingReads(clientWith(get));
    await expect(client.products.get({ id: 'prd_01' })).rejects.toThrow('unreachable');
    await expect(client.products.get({ id: 'prd_01' })).resolves.toBe(lamp);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('leaves the other reads as they are', async () => {
    const list = vi.fn(() => Promise.resolve([]));
    const client = sharingReads(clientWith(vi.fn(), list));
    await client.products.list(['prd_01']);
    await client.products.list(['prd_01']);
    expect(list).toHaveBeenCalledTimes(2);
  });
});
