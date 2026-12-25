import { manualClock, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import {
  FEED_MAX_AGE_MS,
  type FeedRecord,
  type FeedRepository,
  type FedProduct,
  MakeProductFeeds,
  ProductFeeds,
} from './product-feeds.ts';

const NOW = new Date('2026-12-25T10:00:00.000Z');
const STORE = '0193a9c4-1a2b-7c3d-8e4f-0000000000a1' as Uuid;
const id = (n: number) => `0193a9c4-1a2b-7c3d-8e4f-${String(n).padStart(12, '0')}` as Uuid;

function product(n: number): FedProduct {
  return {
    id: id(n),
    handle: `lamp-${String(n)}`,
    title: `Lamp ${String(n)}`,
    descriptionHtml: '',
    vendor: null,
    productType: null,
    // The third has no image that can be shown.
    mediaIds: [id(n === 3 ? 9_999 : 5_000)],
    variants: [
      {
        id: id(10_000 + n),
        title: 'Default',
        sku: null,
        barcode: null,
        weightGrams: null,
        priceAmount: 1_000,
        compareAtAmount: null,
        mediaId: null,
        optionValues: [],
      },
    ],
  };
}

function world(count = 3) {
  const clock = manualClock(NOW);
  const records = new Map<string, FeedRecord>();
  const objects = new Map<string, string>();
  const failures: unknown[] = [];
  const catalog = Array.from({ length: count }, (_, index) => product(index + 1));
  const state = { isBroken: false, requests: 0, onPage: (): void => undefined };
  let next = 0;
  const feeds = (): FeedRepository => ({
    list: () => Promise.resolve([...records.values()]),
    enable: (channel, isEnabled) => {
      const record: FeedRecord = {
        fileKey: null,
        generatedAt: null,
        itemsCount: 0,
        skippedCount: 0,
        failedAt: null,
        ...records.get(channel),
        channel,
        isEnabled,
      };
      records.set(channel, record);
      return Promise.resolve(record);
    },
    made: (channel, file, now) => {
      const record = records.get(channel);
      if (record?.isEnabled !== true) return Promise.resolve(false);
      records.set(channel, { ...record, ...file, generatedAt: now, failedAt: null });
      return Promise.resolve(true);
    },
    failed: (channel, now) => {
      const record = records.get(channel);
      if (record !== undefined) records.set(channel, { ...record, failedAt: now });
      return Promise.resolve();
    },
  });
  const files = {
    writer: (key: string) => {
      const parts: string[] = [];
      return {
        write: (bytes: Uint8Array) => {
          parts.push(new TextDecoder().decode(bytes));
          return state.isBroken ? Promise.reject(new Error('Storage is down')) : Promise.resolve();
        },
        finish: () => {
          objects.set(key, parts.join(''));
          return Promise.resolve();
        },
        abort: () => Promise.resolve(),
      };
    },
    remove: (keys: readonly string[]) => {
      for (const key of keys) objects.delete(key);
      return Promise.resolve();
    },
    readUrl: (key: string) => Promise.resolve(`https://files.example/${key}`),
  };
  const feature = new ProductFeeds({
    clock,
    feeds,
    files,
    request: () => {
      state.requests += 1;
      return Promise.resolve();
    },
  });
  const making = new MakeProductFeeds({
    clock,
    ids: { next: () => id((next += 1)) },
    feeds,
    files,
    shop: () =>
      Promise.resolve({ name: 'Lamps', origin: 'https://lamps.example', currency: 'EUR' }),
    products: (after, limit) => {
      state.onPage();
      return Promise.resolve(
        catalog.filter((each) => after === null || each.id > after).slice(0, limit),
      );
    },
    forSale: () => Promise.resolve(new Map()),
    images: (ids) =>
      Promise.resolve(
        new Map(
          ids.filter((each) => each !== id(9_999)).map((each) => [each, 'https://img.example/1']),
        ),
      ),
    onFailure: (error) => failures.push(error),
  });
  const make = (all = false) => making.execute(STORE, (fn) => fn(), { all });
  return { clock, failures, feature, feeds, make, objects, records, state };
}

describe('product feeds (MKT-002, P6.5.4)', () => {
  it('are off until the merchant turns one on, which makes it soon', async () => {
    const { feature, make, objects, state } = world();
    expect(await feature.list()).toMatchObject([
      { channel: 'google', isEnabled: false },
      { channel: 'meta', isEnabled: false },
    ]);
    expect(await make()).toEqual({ made: 0 });

    await feature.enable('google', true);
    expect(state.requests).toBe(1);
    expect(await feature.file('google')).toBeNull();
    expect(await make()).toEqual({ made: 1 });
    expect(await feature.list()).toMatchObject([
      { channel: 'google', itemsCount: 2, skippedCount: 1, generatedAt: NOW },
      { channel: 'meta' },
    ]);
    const [xml = ''] = objects.values();
    expect(xml.match(/<item>/g)).toHaveLength(2);
    expect(xml.endsWith('</channel>\n</rss>\n')).toBe(true);
    const file = await feature.file('google');
    expect(await feature.readUrl(file?.fileKey ?? '')).toContain(`stores/${STORE}/feeds/google-`);
  });

  it('are made again when they are six hours old, in the place of the file before', async () => {
    const { clock, feature, make, objects } = world();
    await feature.enable('meta', true);
    await make();
    const [first] = objects.keys();
    clock.advance(60 * 60 * 1_000);
    expect(await make()).toEqual({ made: 0 });
    clock.advance(FEED_MAX_AGE_MS);
    expect(await make()).toEqual({ made: 1 });
    expect([...objects.keys()]).toHaveLength(1);
    expect([...objects.keys()]).not.toContain(first);
  });

  it('hold every product of a large store', async () => {
    const { feature, make, records } = world(250);
    await feature.enable('google', true);
    await make(true);
    expect(records.get('google')).toMatchObject({ itemsCount: 249, skippedCount: 1 });
  });

  it('keep the file before when making one fails, and say when', async () => {
    const { clock, failures, feature, make, objects, records, state } = world();
    await feature.enable('google', true);
    await make();
    const before = [...objects.keys()];
    clock.advance(1_000);
    state.isBroken = true;
    expect(await make(true)).toEqual({ made: 0 });
    expect(failures).toHaveLength(1);
    expect([...objects.keys()]).toEqual(before);
    expect(records.get('google')).toMatchObject({ fileKey: before[0], failedAt: clock.now() });
  });

  it('leave no file when one is turned off while it is made', async () => {
    const { feature, feeds, make, objects, state } = world();
    await feature.enable('google', true);
    state.onPage = () => void feeds().enable('google', false, NOW);
    expect(await make()).toEqual({ made: 0 });
    expect(objects.size).toBe(0);
    expect(await feature.file('google')).toBeNull();
  });
});
