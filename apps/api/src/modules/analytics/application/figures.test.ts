// ANL-001, ANL-002: the dashboard and the reports say what the orders and the visits say.
import { manualClock, money, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { type ConsentChoice, CONSENT_CLEANUP_BATCH, ConsentRecords } from './consent.ts';
import { CountVisits, dayIn } from './counting.ts';
import { ShowOverview } from './overview.ts';
import type { Traffic } from './ports.ts';
import { type ReportDependencies, type ReportName, ShowReports } from './reports.ts';

const id = (n: number) => `0193a9c4-1a2b-7c3d-8e4f-${String(n).padStart(12, '0')}` as Uuid;
const PERIOD = { from: '2026-12-02', to: '2026-12-03' };
const NO_TRAFFIC: Traffic = {
  sessions: 0,
  viewedProduct: 0,
  addedToCart: 0,
  startedCheckout: 0,
  purchased: 0,
};
const [LAMP, MUG] = [id(1), id(2)] as const;
const product = (productId: Uuid, title: string, quantity: number, sales: number) => ({
  productId,
  title,
  quantity,
  refundedQuantity: 0,
  sales,
});

describe('the dashboard (ANL-001)', () => {
  const byDay = [
    { date: '2026-11-30', orders: 1, sales: 1_000 },
    { date: '2026-12-02', orders: 2, sales: 5_001 },
    { date: '2026-12-03', orders: 1, sales: 2_000 },
  ];
  const within = (date: string, { from, to }: typeof PERIOD) => date >= from && date <= to;
  const overview = new ShowOverview({
    orders: () => ({
      byDay: (range) => Promise.resolve(byDay.filter(({ date }) => within(date, range))),
      byProduct: () => Promise.resolve([product(LAMP, 'Lamp', 3, 7_001)]),
    }),
    store: () => ({
      sessionsByDay: ({ from }) =>
        Promise.resolve(new Map(from === PERIOD.from ? [['2026-12-03', 8]] : [])),
      sources: () => Promise.resolve([{ source: 'instagram', sessions: 5 }]),
      traffic: ({ from }) =>
        Promise.resolve(
          from === PERIOD.from ? { ...NO_TRAFFIC, sessions: 8, purchased: 3 } : NO_TRAFFIC,
        ),
    }),
  });

  it('adds up the days, and sets them beside as many days before', async () => {
    expect(await overview.execute(PERIOD, 'Europe/Berlin', 'EUR')).toMatchObject({
      previousPeriod: { from: '2026-11-30', to: '2026-12-01' },
      sales: { current: money(7_001, 'EUR'), previous: money(1_000, 'EUR') },
      orders: { current: 3, previous: 1 },
      averageOrderValue: { current: money(2_334, 'EUR'), previous: money(1_000, 'EUR') },
      sessions: { current: 8, previous: 0 },
      funnel: { sessions: 8, purchased: 3 },
      topProducts: [{ productId: LAMP, quantity: 3, sales: money(7_001, 'EUR') }],
      topSources: [{ source: 'instagram', sessions: 5 }],
    });
  });

  it('has a figure for every day, and no share of nobody', async () => {
    const { conversionBps, days, previousDays } = await overview.execute(PERIOD, 'UTC', 'EUR');

    expect(conversionBps).toEqual({ current: 3_750, previous: null });
    expect(days).toEqual([
      { date: '2026-12-02', sales: money(5_001, 'EUR'), orders: 2, sessions: 0 },
      { date: '2026-12-03', sales: money(2_000, 'EUR'), orders: 1, sessions: 8 },
    ]);
    expect(previousDays[1]).toEqual({
      date: '2026-12-01',
      sales: money(0, 'EUR'),
      orders: 0,
      sessions: 0,
    });
  });
});

describe('the reports (ANL-002)', () => {
  const [HOME, GIFTS, HERE, THERE] = [id(11), id(12), id(21), id(22)] as const;
  const level = (variantId: Uuid, productTitle: string, onHand: number, available: number) => ({
    variantId,
    productTitle,
    variantTitle: '',
    sku: null,
    onHand,
    available,
  });
  const pages = new Map([
    [`${HERE} `, { levels: [level(LAMP, 'Lamp', 5, 4)], last: LAMP }],
    [`${HERE} ${LAMP}`, { levels: [level(MUG, 'Mug', 9, 9)], last: null }],
    [`${THERE} `, { levels: [level(LAMP, 'Lamp', 2, 1)], last: null }],
  ]);
  const deps: ReportDependencies = {
    max: 2,
    orders: () =>
      ({
        byDay: () => Promise.resolve([{ date: '2026-12-02', orders: 2, sales: 5_000 }]),
        byProduct: () =>
          Promise.resolve([product(LAMP, 'Lamp', 1, 3_000), product(MUG, 'Mug', 4, 4_000)]),
        byCountry: () =>
          Promise.resolve([
            { key: 'DE', orders: 1, sales: 100 },
            { key: '', orders: 1, sales: 50 },
          ]),
        byChannel: () => Promise.resolve([{ key: 'draft_order', orders: 1, sales: 100 }]),
        bySource: () =>
          Promise.resolve([
            { source: 'news', medium: 'email', campaign: 'may', orders: 1, sales: 100 },
            { source: null, medium: null, campaign: null, orders: 3, sales: 90 },
            { source: 'direct', medium: null, campaign: null, orders: 1, sales: 80 },
          ]),
        byCustomerType: () =>
          Promise.resolve([{ key: 'returning', customers: 1, orders: 2, sales: 500 }]),
        discountUsage: () =>
          Promise.resolve([
            { code: 'TEN', title: 'Ten', ordersCount: 1, discountTotal: 10, revenue: 90 },
          ]),
        unitsSold: () => Promise.resolve(new Map([[MUG, 4]])),
        // Verified boundary of the test: the parts of the usage that the report reads.
      }) as unknown as ReturnType<ReportDependencies['orders']>,
    store: () => ({ sources: () => Promise.resolve([{ source: 'google', sessions: 7 }]) }),
    catalog: {
      collectionsOf: () =>
        Promise.resolve([
          { productId: LAMP, collectionId: HOME, title: 'Home' },
          { productId: LAMP, collectionId: GIFTS, title: 'Gifts' },
        ]),
    },
    inventory: {
      locations: () => Promise.resolve([{ id: HERE }, { id: THERE }]),
      levels: (location, after) =>
        Promise.resolve(pages.get(`${location} ${after ?? ''}`) ?? { levels: [], last: null }),
    },
  };
  const show = (report: ReportName, max = deps.max) =>
    new ShowReports({ ...deps, max }).execute(report, {
      period: PERIOD,
      timeZone: 'UTC',
      currency: 'EUR',
    });

  it.each<[ReportName, readonly unknown[]]>([
    ['sales_by_day', ['2026-12-02', 2, 5_000]],
    ['sales_by_product', ['Lamp', 1, 0, 3_000]],
    ['sales_by_discount', ['TEN', 'Ten', 1, 10, 90]],
    ['sales_by_country', ['DE', 1, 100]],
    ['sales_by_channel', ['draft_order', 1, 100]],
    ['sales_by_source', ['news', 'email', 'may', 1, 100]],
    ['customers', ['returning', 1, 2, 500]],
    ['sessions_by_source', ['google', 7]],
  ])('%s has a cell for each of its columns', async (report, first) => {
    const { columns, rows } = await show(report);

    expect(rows[0]).toEqual(first);
    for (const row of rows) expect(row).toHaveLength(columns.length);
  });

  it('count a product in each of its collections, and one in none by itself', async () => {
    expect((await show('sales_by_collection', 10)).rows).toEqual([
      [null, 4, 4_000],
      ['Home', 1, 3_000],
      ['Gifts', 1, 3_000],
    ]);
  });

  it('add up the stock of every location, what sold most first', async () => {
    expect((await show('inventory')).rows).toEqual([
      ['Mug', '', null, 9, 9, 4],
      ['Lamp', '', null, 7, 5, 0],
    ]);
  });

  it('say when there is more than they show, and where nobody gave a country', async () => {
    const sources = await show('sales_by_source');
    expect([sources.rows.length, sources.isTruncated]).toEqual([2, true]);
    const countries = await show('sales_by_country');
    expect([countries.rows[1], countries.isTruncated]).toEqual([[null, 1, 50], false]);
  });
});

describe('the days that are counted (P6.4.2)', () => {
  it('are the store’s own', async () => {
    const now = new Date('2026-12-31T21:00:00.000Z');
    const counted: unknown[] = [];
    const visits = new CountVisits({
      clock: manualClock(now),
      store: () =>
        ({
          countDay: (...asked: unknown[]) => {
            counted.push(asked);
            return Promise.resolve();
          },
        }) as never,
    });
    await visits.countDay(0, 'Asia/Tehran');
    await visits.countDay(1, 'Asia/Tehran');

    expect(dayIn('UTC', now)).toBe('2026-12-31');
    expect(counted).toEqual([
      ['2027-01-01', 'Asia/Tehran', now],
      ['2026-12-31', 'Asia/Tehran', now],
    ]);
  });
});

describe('the record of a choice (SFR-011)', () => {
  it('is kept for two years', async () => {
    const now = new Date('2026-12-25T00:00:00.000Z');
    const kept: unknown[] = [];
    const records = new ConsentRecords({
      clock: manualClock(now),
      records: () => ({
        append: (...asked) => {
          kept.push(asked);
          return Promise.resolve();
        },
        removeBefore: (...asked) => {
          kept.push(asked);
          return Promise.resolve(0);
        },
      }),
    });
    const choice: ConsentChoice = {
      consentId: id(1),
      analytics: true,
      marketing: false,
      region: 'opt_in',
      version: 1,
    };
    await records.record(choice);
    await records.cleanUp();

    expect(kept).toEqual([
      [choice, now],
      [new Date('2024-12-25T00:00:00.000Z'), CONSENT_CLEANUP_BATCH],
    ]);
  });
});
