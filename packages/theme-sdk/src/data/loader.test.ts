import { afterEach, describe, expect, it, vi } from 'vitest';

import { featuredCollection, hero, productMain } from '../../test/fixture-theme/theme.tsx';
import { defineBlock, defineSection } from '../define.ts';
import { loadSection } from '../runtime/sections.ts';
import { s } from '../settings.ts';
import type { StorefrontClient } from './client.ts';
import { LOADER_TIMEOUT_MS, runLoader } from './loader.ts';

afterEach(() => {
  vi.useRealTimers();
});

describe('runLoader', () => {
  it('returns the loader’s data', async () => {
    expect(await runLoader(() => Promise.resolve({ products: [] }))).toEqual({
      status: 'loaded',
      data: { products: [] },
    });
  });

  it('returns a failure instead of rejecting', async () => {
    const error = new Error('API unavailable');
    expect(await runLoader(() => Promise.reject(error))).toEqual({ status: 'failed', error });
  });

  it('gives up after the time budget and aborts the loader’s signal', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const outcome = runLoader(
      (received) => {
        signal = received;
        return new Promise(() => undefined);
      },
      { timeoutMs: 50 },
    );
    await vi.advanceTimersByTimeAsync(49);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await outcome).toEqual({ status: 'timed_out' });
    expect(signal?.aborted).toBe(true);
    expect((signal?.reason as DOMException).name).toBe('TimeoutError');
  });

  it('has a default budget', async () => {
    vi.useFakeTimers();
    const outcome = runLoader(() => new Promise(() => undefined));
    await vi.advanceTimersByTimeAsync(LOADER_TIMEOUT_MS);
    expect(await outcome).toEqual({ status: 'timed_out' });
  });
});

describe('loadSection', () => {
  const route = {
    templateKey: 'index' as const,
    path: '/',
    resource: null,
    searchParams: {},
    query: {},
  };
  const products = vi.fn(() => Promise.resolve([]));
  const get = vi.fn(() => Promise.resolve(null));
  const storefront = {
    collections: { products },
    products: { get },
  } as unknown as StorefrontClient;

  it('gives null data to a section without a loader', async () => {
    expect(await loadSection(hero, { settings: {}, blocks: [], storefront, route })).toEqual({
      status: 'loaded',
      data: null,
    });
  });

  it('runs a section’s loader with its resolved settings, the client and the route', async () => {
    const settings = { heading: 'x', collection: 'col_1', count: 6, columns: '4' };
    expect(
      await loadSection(featuredCollection, {
        settings,
        blocks: [],
        storefront,
        route,
        timeoutMs: 100,
      }),
    ).toEqual({
      status: 'loaded',
      data: { products: [] },
    });
    expect(products).toHaveBeenCalledWith('col_1', { limit: 6 });
    const product = {
      ...route,
      templateKey: 'product' as const,
      resource: { type: 'product' as const, id: 'prod_1', handle: 'lamp' },
    };
    expect(
      await loadSection(productMain, { settings: {}, blocks: [], storefront, route: product }),
    ).toEqual({
      status: 'loaded',
      data: null,
    });
    expect(get).toHaveBeenCalledWith({ id: 'prod_1' });
  });

  it('gives the loader the section’s blocks, for what they name (P5-WP10)', async () => {
    const look = defineSection({
      type: 'look',
      name: 'Look',
      blocks: [
        defineBlock({
          type: 'piece',
          name: 'Piece',
          settings: { product: s.product({ label: 'Product' }) },
        }),
      ],
      loader: ({ blocks }) =>
        Promise.resolve(blocks.map(({ id, settings }) => [id, settings.product])),
      Component: () => null,
    });
    const blocks = [
      { id: 'a', type: 'piece', settings: { product: 'prod_1' } },
      { id: 'b', type: 'piece', settings: { product: null } },
    ];
    expect(await loadSection(look, { settings: {}, blocks, storefront, route })).toEqual({
      status: 'loaded',
      data: [
        ['a', 'prod_1'],
        ['b', null],
      ],
    });
  });
});
