// Segments end to end (P6-WP1 Verify): who is in a segment, asked over HTTP and answered by
// PostgreSQL, against fixtures whose membership is worked out here in plain code, for every
// condition alone and for many mixes of them. Then the counts, the timeline, the unsubscribe link,
// and that one store's segments say nothing of another's customers.
import { randomUUID } from 'node:crypto';

import { etagOf, PUBLISHABLE_KEY_HEADER, type SegmentCondition } from '@sb/contracts';
import { createSeededRandom, encodeTypeId, ID_PREFIXES, systemClock, type Uuid } from '@sb/core';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { MarketingAudience } from './application/email-preferences.ts';
import { SegmentUseCases } from './application/segments.ts';

const { database } = inject('testServices');

let harness: Harness;
let system: Pool;
let lamps: Merchant;
let mugs: Merchant;
let shopKey: string;

const DAY = 24 * 60 * 60 * 1_000;
/** The API under test reads the system's clock, and so do its fixtures. */
const NOW = systemClock.now().getTime();

interface Fixture {
  readonly id: Uuid;
  readonly email: string;
  readonly spent: number;
  readonly orders: number;
  /** Days ago; `null` without an order. */
  readonly lastOrder: number | null;
  readonly joined: number;
  readonly country: string | null;
  readonly region: string;
  readonly tags: readonly string[];
  readonly subscribed: boolean;
  readonly state: 'guest' | 'registered' | 'disabled';
}

const random = createSeededRandom('segments');
const pick = <T>(values: readonly T[]): T => {
  const byte = new Uint8Array(1);
  random(byte);
  return values[(byte[0] ?? 0) % values.length] as T;
};

/** Values on both sides of every bound the conditions below compare with. */
const FIXTURES: readonly Fixture[] = Array.from({ length: 60 }, (_, index) => {
  const orders = pick([0, 0, 1, 2, 5]);
  const country = pick([null, 'IR', 'IR', 'DE', 'US']);
  return {
    id: randomUUID() as Uuid,
    email: `c${String(index)}-${randomUUID().slice(0, 6)}@example.test`,
    spent: orders === 0 ? 0 : pick([5_000, 10_000, 25_000]),
    orders,
    lastOrder: orders === 0 ? null : pick([1, 29, 31, 200]),
    joined: pick([2, 29, 31, 400]),
    country,
    region: country === 'IR' ? pick(['23', '10', '']) : country === 'US' ? pick(['CA', 'NY']) : '',
    tags: pick([[], ['vip'], ['VIP', 'wholesale'], ['wholesale']]),
    subscribed: pick([true, false]),
    state: pick(['guest', 'registered', 'disabled']),
  };
});

/** What each condition means, said a second time. */
function holds(customer: Fixture, { field, relation, value }: SegmentCondition): boolean {
  const compare = (actual: number, bound: number) =>
    relation === 'at_least'
      ? actual >= bound
      : relation === 'at_most'
        ? actual <= bound
        : actual === bound;
  const days = (ago: number | null, bound: number) =>
    ago !== null && (relation === 'within_days' ? ago < bound : ago > bound);
  switch (field) {
    case 'totalSpent':
      return compare(customer.spent, value);
    case 'ordersCount':
      return compare(customer.orders, value);
    case 'lastOrder':
      return days(customer.lastOrder, value);
    case 'joined':
      return days(customer.joined, value);
    case 'location': {
      const place =
        value.length === 2 ? customer.country : `${String(customer.country)}-${customer.region}`;
      return (place === value) === (relation === 'is');
    }
    case 'tag':
      return (
        customer.tags.some((tag) => tag.toLowerCase() === value.toLowerCase()) ===
        (relation === 'has')
      );
    case 'marketing':
      return customer.subscribed === (value === 'subscribed');
    case 'account':
      return (customer.state === value) === (relation === 'is');
  }
}

const CONDITIONS: readonly SegmentCondition[] = [
  { field: 'totalSpent', relation: 'at_least', value: 10_000 },
  { field: 'totalSpent', relation: 'at_most', value: 5_000 },
  { field: 'ordersCount', relation: 'at_least', value: 2 },
  { field: 'ordersCount', relation: 'at_most', value: 1 },
  { field: 'ordersCount', relation: 'equals', value: 0 },
  { field: 'lastOrder', relation: 'within_days', value: 30 },
  { field: 'lastOrder', relation: 'before_days', value: 30 },
  { field: 'joined', relation: 'within_days', value: 30 },
  { field: 'joined', relation: 'before_days', value: 30 },
  { field: 'location', relation: 'is', value: 'IR' },
  { field: 'location', relation: 'is_not', value: 'IR' },
  { field: 'location', relation: 'is', value: 'IR-23' },
  { field: 'location', relation: 'is_not', value: 'US-CA' },
  { field: 'tag', relation: 'has', value: 'vip' },
  { field: 'tag', relation: 'has_not', value: 'Wholesale' },
  { field: 'marketing', relation: 'is', value: 'subscribed' },
  { field: 'marketing', relation: 'is', value: 'not_subscribed' },
  { field: 'account', relation: 'is', value: 'registered' },
  { field: 'account', relation: 'is_not', value: 'disabled' },
];

const admin = (store: Merchant, method: string, path: string, body?: unknown, version?: number) =>
  harness.call(method, `/admin/v1/stores/${store.storeId}${path}`, {
    cookie: store.cookie,
    ...(body === undefined ? {} : { body }),
    ...(version === undefined ? {} : { headers: { 'if-match': etagOf(version) } }),
  });

const inStore = <T>(store: Merchant, fn: () => Promise<T>): Promise<T> =>
  harness.api
    .get(UnitOfWork, { strict: false })
    .run({ storeId: store.storeUuid, actor: { kind: 'system', task: 'segments test' } }, fn);

async function insertFixtures(): Promise<void> {
  for (const customer of FIXTURES) {
    const ago = (days: number) => new Date(NOW - days * DAY);
    const joined = ago(customer.joined);
    await system.query(
      `insert into tenant.customers (id, store_id, email, first_name, last_name, state,
         accepts_email_marketing, marketing_consent_at, marketing_consent_source, tags, note,
         orders_count, total_spent_amount, last_order_at, version, created_at, updated_at)
       values ($1, $2, $3, '', '', $4, $5, $6, $7, $8, '', $9, $10, $11, 1, $12, $12)`,
      [
        customer.id,
        lamps.storeUuid,
        customer.email,
        customer.state,
        customer.subscribed,
        customer.subscribed ? joined : null,
        customer.subscribed ? 'checkout' : null,
        customer.tags,
        customer.orders,
        customer.spent,
        customer.lastOrder === null ? null : ago(customer.lastOrder),
        joined,
      ],
    );
    if (customer.country === null) continue;
    await system.query(
      `insert into tenant.customer_addresses (store_id, customer_id, first_name, last_name,
         company, address1, address2, city, region_code, postal_code, country_code, phone,
         is_default, created_at, updated_at)
       values ($1, $2, '', '', '', 'Street 1', '', '', $3, '', $4, '', true, $5, $5),
              ($1, $2, '', '', '', 'Street 2', '', '', '', '', 'FR', '', false, $5, $5)`,
      [lamps.storeUuid, customer.id, customer.region, customer.country, joined],
    );
  }
}

/** Everyone the list answers for the segment, page by page. */
async function membersOf(segmentId: string): Promise<string[]> {
  const found: string[] = [];
  let cursor = '';
  do {
    const answered = await admin(
      lamps,
      'GET',
      `/customers?limit=25&segmentId=${segmentId}${cursor === '' ? '' : `&cursor=${cursor}`}`,
    );
    expect(answered.status, answered.text).toBe(200);
    found.push(...(answered.body.data as { id: string }[]).map(({ id }) => id));
    cursor = (answered.body.page as { nextCursor: string | null }).nextCursor ?? '';
  } while (cursor !== '');
  return found.toSorted();
}

const expected = (match: 'all' | 'any', conditions: readonly SegmentCondition[]) =>
  FIXTURES.filter((customer) =>
    match === 'all'
      ? conditions.every((condition) => holds(customer, condition))
      : conditions.some((condition) => holds(customer, condition)),
  )
    .map(({ id }) => encodeTypeId(ID_PREFIXES.customer, id))
    .toSorted();

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  lamps = await harness.merchantWithStore('lamps');
  mugs = await harness.merchantWithStore('mugs');
  shopKey = String((await admin(lamps, 'POST', '/publishable-keys', { name: 'x' })).body.key);
  await insertFixtures();
});

afterAll(async () => {
  await system.end();
  await harness.close();
});

beforeEach(() => harness.resetRateLimits());

describe('who is in a segment (P6-WP1 Verify)', () => {
  it('is the same as the fixtures say, for every condition alone', async () => {
    for (const condition of CONDITIONS) {
      const query = new URLSearchParams({ conditions: JSON.stringify([condition]) });
      const counted = await admin(lamps, 'GET', `/segments/matches?${query.toString()}`);
      const members = expected('all', [condition]);
      expect(counted.body, JSON.stringify(condition)).toEqual({ count: members.length });
      // A fixture that puts nobody, or everybody, on one side proves nothing.
      expect(members.length).toBeGreaterThan(0);
      expect(members.length).toBeLessThan(FIXTURES.length);
    }
  });

  it('is the same for mixes of conditions, saved, listed and asked of one customer', async () => {
    for (let round = 0; round < 12; round += 1) {
      const conditions = Array.from({ length: 1 + (round % 4) }, () => pick(CONDITIONS));
      const match = round % 2 === 0 ? 'any' : 'all';
      const name = `Mix ${String(round)}`;
      const made = await admin(lamps, 'POST', '/segments', { name, match, conditions });
      expect(made.status, made.text).toBe(201);
      const members = expected(match, conditions);
      expect(made.body.customersCount).toBe(members.length);
      expect(await membersOf(String(made.body.id)), JSON.stringify(conditions)).toEqual(members);
    }
  });

  it('is counted again by the worker once customers changed', async () => {
    const conditions = [{ field: 'tag', relation: 'has', value: 'counted-later' }];
    const made = await admin(lamps, 'POST', '/segments', { name: 'Later', conditions });
    expect(made.body.customersCount).toBe(0);
    await system.query(`update tenant.customers set tags = array['counted-later'] where id = $1`, [
      FIXTURES[0]?.id,
    ]);
    await inStore(lamps, () => harness.api.get(SegmentUseCases, { strict: false }).recount());
    const read = await admin(lamps, 'GET', `/segments/${String(made.body.id)}`);
    expect(read.body).toMatchObject({ customersCount: 1, version: 1 });
    await system.query(`update tenant.customers set tags = $2 where id = $1`, [
      FIXTURES[0]?.id,
      FIXTURES[0]?.tags,
    ]);
  });
});

describe('a store’s segments', () => {
  it('have names of their own, are changed at the version read, and deleted', async () => {
    const conditions = [CONDITIONS[0]];
    const made = await admin(lamps, 'POST', '/segments', { name: 'Big spenders', conditions });
    const path = `/segments/${String(made.body.id)}`;
    expect(
      (await admin(lamps, 'POST', '/segments', { name: 'BIG SPENDERS', conditions })).status,
    ).toBe(409);
    expect((await admin(lamps, 'PATCH', path, { name: 'Spenders' }, 1)).body.version).toBe(2);
    expect((await admin(lamps, 'PATCH', path, { name: 'Again' }, 1)).status).toBe(412);
    const other = await admin(lamps, 'POST', '/segments', { name: 'Other', conditions });
    expect(
      (await admin(lamps, 'PATCH', `/segments/${String(other.body.id)}`, { name: 'spenders' }, 1))
        .status,
    ).toBe(409);
    expect((await admin(lamps, 'GET', '/segments?q=spend&sort=-name')).body.data).toHaveLength(1);
    expect((await admin(lamps, 'DELETE', path)).status).toBe(204);
    expect((await admin(lamps, 'GET', path)).status).toBe(404);
  });

  it('are listed by name, page by page', async () => {
    const names: string[] = [];
    let cursor = '';
    do {
      const page = await admin(
        lamps,
        'GET',
        `/segments?limit=5${cursor === '' ? '' : `&cursor=${cursor}`}`,
      );
      names.push(...(page.body.data as { name: string }[]).map(({ name }) => name));
      cursor = (page.body.page as { nextCursor: string | null }).nextCursor ?? '';
    } while (cursor !== '');
    expect(names.length).toBeGreaterThan(10);
    expect(new Set(names).size).toBe(names.length);
  });

  it('see no customer of another store, and are not found from there', async () => {
    const made = await admin(mugs, 'POST', '/segments', {
      name: 'Everyone',
      match: 'any',
      conditions: [CONDITIONS[4], CONDITIONS[2]],
    });
    expect(made.body.customersCount).toBe(0);
    expect((await admin(lamps, 'GET', `/segments/${String(made.body.id)}`)).status).toBe(404);
    expect((await admin(lamps, 'GET', `/customers?segmentId=${String(made.body.id)}`)).status).toBe(
      422,
    );
  });
});

describe('customers are found (CUS-004)', () => {
  it('by a phone however its digits are written, by tag and by consent', async () => {
    const email = `phone-${randomUUID().slice(0, 6)}@example.test`;
    await admin(lamps, 'POST', '/customers', {
      email,
      phone: '+98 (912) 345-6789',
      tags: ['Phoned'],
    });
    const found = async (query: string) =>
      ((await admin(lamps, 'GET', `/customers?${query}`)).body.data as { email: string }[]).map(
        (customer) => customer.email,
      );
    for (const phone of ['09123456789', '912 345', '+989123456789']) {
      expect(await found(`q=${encodeURIComponent(phone)}`), phone).toEqual([email]);
    }
    expect(await found('tag=phoned')).toEqual([email]);
    expect(await found('marketing=subscribed&limit=100')).toHaveLength(
      FIXTURES.filter(({ subscribed }) => subscribed).length,
    );
  });
});

describe('a customer’s timeline and consent (CUS-004, MKT-003)', () => {
  it('tells how they came, what staff noted, and that they unsubscribed by the link', async () => {
    const email = `ada-${randomUUID().slice(0, 6)}@example.test`;
    const made = await admin(lamps, 'POST', '/customers', { email, acceptsMarketing: true });
    const events = `/customers/${String(made.body.id)}/events`;
    expect((await admin(lamps, 'POST', events, { message: 'Called back' })).status).toBe(201);

    const audience = harness.api.get(MarketingAudience, { strict: false });
    const member = await inStore(lamps, () => audience.member(lamps.storeUuid, email));
    const link = `/storefront/v1/email-preferences/${member?.token ?? ''}`;
    const headers = { [PUBLISHABLE_KEY_HEADER]: shopKey };
    expect((await harness.call('GET', link, { headers })).body).toMatchObject({ marketing: true });
    const left = await harness.call('PUT', link, { headers, body: { marketing: false } });
    expect(left.status, left.text).toBe(200);

    // Whoever unsubscribed is excluded from every later marketing email.
    expect(await inStore(lamps, () => audience.member(lamps.storeUuid, email))).toBeNull();
    const timeline = await admin(lamps, 'GET', events);
    expect(
      (timeline.body.data as { type: string; data: object; actor: { type: string } }[]).map(
        ({ type, data, actor }) => [type, data, actor.type],
      ),
    ).toEqual([
      ['unsubscribed', { source: 'email_link' }, 'shopper'],
      ['comment', {}, 'user'],
      ['subscribed', { source: 'admin' }, 'user'],
      ['created', {}, 'user'],
    ]);
    // The link is this store's alone.
    const elsewhere = String(
      (await admin(mugs, 'POST', '/publishable-keys', { name: 'x' })).body.key,
    );
    expect(
      (await harness.call('GET', link, { headers: { [PUBLISHABLE_KEY_HEADER]: elsewhere } }))
        .status,
    ).toBe(404);
  });
});
