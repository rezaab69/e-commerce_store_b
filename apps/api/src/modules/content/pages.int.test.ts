// Pages, blogs, articles, redirects and the store's forms end to end (P5-WP6; CNT-002 to CNT-004,
// CNT-006): what the merchant writes, what shoppers read, and what a new handle leaves behind.
import { etagOf, PUBLISHABLE_KEY_HEADER } from '@sb/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';

const { database } = inject('testServices');

let harness: Harness;
let system: Pool;
let merchant: Merchant;
let other: Merchant;
let shop: (path: string, method?: string, body?: unknown) => ReturnType<Harness['call']>;

function admin(method: string, suffix: string, body?: unknown, version?: number) {
  return harness.call(method, `/admin/v1/stores/${merchant.storeId}${suffix}`, {
    cookie: merchant.cookie,
    ...(body === undefined ? {} : { body }),
    ...(version === undefined ? {} : { headers: { 'if-match': etagOf(version) } }),
  });
}

/** Creates something and answers its identifier. */
async function made(suffix: string, body: object): Promise<string> {
  const reply = await admin('POST', suffix, body);
  expect(reply.status, reply.text).toBe(201);
  return String(reply.body.id);
}

async function leadsTo(path: string): Promise<unknown> {
  const query = new URLSearchParams({ path }).toString();
  const reply = await shop(`/redirects/resolve?${query}`);
  expect(reply.status, reply.text).toBe(200);
  return reply.body.to;
}

async function events(type: string): Promise<number> {
  const { rows } = await system.query<{ count: number }>(
    'select count(*)::int as count from platform.outbox_events where store_id = $1 and type = $2',
    [merchant.storeUuid, type],
  );
  return rows[0]?.count ?? 0;
}

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  merchant = await harness.merchantWithStore('content');
  other = await harness.merchantWithStore('content-rival');
  const key = await admin('POST', '/publishable-keys', { name: 'Shop' });
  const headers = { [PUBLISHABLE_KEY_HEADER]: String(key.body.key) };
  shop = (path, method = 'GET', body) =>
    harness.call(method, `/storefront/v1${path}`, {
      headers,
      ...(body === undefined ? {} : { body }),
    });
});

beforeEach(() => harness.resetRateLimits());

afterAll(async () => {
  await harness.close();
  await system.end();
});

describe('pages (CNT-002)', () => {
  it('reach shoppers once they are visible, and lead on from an old address', async () => {
    const id = await made('/pages', {
      title: 'About us',
      bodyHtml: '<p>Hello</p><script>alert(1)</script>',
    });
    expect((await shop('/pages/about-us')).status).toBe(404);
    const shown = await admin('PATCH', `/pages/${id}`, { published: true }, 1);
    expect(shown.status, shown.text).toBe(200);
    const read = await shop('/pages/About-Us');
    expect(read.body).toMatchObject({ id, title: 'About us', bodyHtml: '<p>Hello</p>' });
    expect(read.headers.get('x-cache-tags')).toContain(`page:${id}`);
    const renamed = await admin('PATCH', `/pages/${id}`, { handle: 'über-uns' }, 2);
    expect(renamed.status, renamed.text).toBe(200);
    expect((await shop('/pages/about-us')).status).toBe(404);
    expect(await leadsTo('/pages/ABOUT-US/')).toBe('/pages/%C3%BCber-uns');
    // Renamed again, the first address follows; renamed back, it is a page's again.
    await admin('PATCH', `/pages/${id}`, { handle: 'about' }, 3);
    expect(await leadsTo('/pages/about-us')).toBe('/pages/about');
    expect(await leadsTo('/pages/über-uns')).toBe('/pages/about');
    await admin('PATCH', `/pages/${id}`, { handle: 'about-us' }, 4);
    expect(await leadsTo('/pages/about-us')).toBeNull();
    expect(await leadsTo('/pages/about')).toBe('/pages/about-us');
    expect(await events('page.updated')).toBe(4);
  });

  it('are listed, searched and paged, and kept apart between stores', async () => {
    for (const title of ['Shipping', 'Size guide', '100% wool']) await made('/pages', { title });
    const first = await admin('GET', '/pages?sort=title&limit=2');
    expect((first.body.data as { title: string }[]).map(({ title }) => title)).toEqual([
      '100% wool',
      'About us',
    ]);
    const { nextCursor } = first.body.page as { nextCursor: string };
    const second = await admin('GET', `/pages?sort=title&limit=2&cursor=${nextCursor}`);
    expect((second.body.data as { title: string }[]).map(({ title }) => title)).toEqual([
      'Shipping',
      'Size guide',
    ]);
    const found = await admin('GET', `/pages?q=${encodeURIComponent('0%')}`);
    expect(found.body.data).toHaveLength(1);
    const taken = await admin('POST', '/pages', { title: 'x', handle: 'shipping' });
    expect(taken.status).toBe(409);
    const rival = await harness.call('GET', `/admin/v1/stores/${other.storeId}/pages`, {
      cookie: other.cookie,
    });
    expect(rival.body.data).toEqual([]);
  });

  it('keep one of two people who change one at once', async () => {
    const id = await made('/pages', { title: 'Contested' });
    const answers = await Promise.all(
      ['a', 'b'].map((title) => admin('PATCH', `/pages/${id}`, { title }, 1)),
    );
    expect(answers.map(({ status }) => status).toSorted((a, b) => a - b)).toEqual([200, 412]);
    expect((await admin('DELETE', `/pages/${id}`, undefined, 1)).status).toBe(412);
    expect((await admin('DELETE', `/pages/${id}`, undefined, 2)).status).toBe(204);
    expect((await admin('GET', `/pages/${id}`)).status).toBe(404);
  });
});

describe('blogs (CNT-003)', () => {
  it('show published articles, newest first, by tag, and lead on when renamed', async () => {
    const blogId = await made('/blogs', { title: 'News' });
    const article = (title: string, more: object) =>
      made(`/blogs/${blogId}/articles`, { title, ...more });
    await article('Old', { publishedAt: '2026-01-01T00:00:00.000Z', tags: ['Shop'] });
    const newId = await article('New', { published: true, tags: ['shop', 'Berlin'] });
    await article('Later', { publishedAt: '2999-01-01T00:00:00.000Z' });
    await article('Hidden', {});

    const list = await shop('/blogs/news/articles?limit=1');
    expect(list.body.data).toMatchObject([{ title: 'New', blog: { handle: 'news' } }]);
    const { nextCursor } = list.body.page as { nextCursor: string };
    const rest = await shop(`/blogs/news/articles?limit=5&cursor=${nextCursor}`);
    expect((rest.body.data as { title: string }[]).map(({ title }) => title)).toEqual(['Old']);
    expect((await shop('/blogs/news/articles?tag=SHOP')).body.data).toHaveLength(2);
    expect((await shop('/blogs/news/articles?tag=berlin')).body.data).toHaveLength(1);
    expect((await shop('/blogs/news/articles/later')).status).toBe(404);
    expect((await shop('/blogs/news/articles/new')).body).toMatchObject({ id: newId });
    expect((await shop('/blogs')).body.data).toMatchObject([{ handle: 'news' }]);

    const renamed = await admin('PATCH', `/blogs/${blogId}`, { handle: 'journal' }, 1);
    expect(renamed.body).toMatchObject({ articlesCount: 4 });
    expect(await leadsTo('/blogs/news')).toBe('/blogs/journal');
    expect(await leadsTo('/blogs/news/old')).toBe('/blogs/journal/old');
    expect(await leadsTo('/blogs/news/hidden')).toBeNull();

    const counts = await shop('/sitemap');
    expect(counts.body).toMatchObject({ blogs: 1, articles: 2 });
    const entries = await shop('/sitemap/articles');
    expect((entries.body.data as { handle: string }[]).map(({ handle }) => handle)).toEqual(
      expect.arrayContaining(['journal/new', 'journal/old']),
    );
    expect((await admin('DELETE', `/blogs/${blogId}`, undefined, 2)).status).toBe(204);
    expect((await shop('/blogs/journal')).status).toBe(404);
  });
});

describe('redirects (CNT-004)', () => {
  it('follow a product and a collection to a new handle, in the same change', async () => {
    const product = await admin('POST', '/products', { title: 'Oak lamp', status: 'active' });
    expect(product.status, product.text).toBe(201);
    const id = String(product.body.id);
    const version = Number(product.body.version);
    await admin('PATCH', `/products/${id}`, { handle: 'oak-desk-lamp' }, version);
    expect(await leadsTo('/products/oak-lamp')).toBe('/products/oak-desk-lamp');
    const collection = await admin('POST', '/collections', { title: 'Sale', published: true });
    const path = `/collections/${String(collection.body.id)}`;
    await admin('PATCH', path, { handle: 'summer' }, Number(collection.body.version));
    expect(await leadsTo('/collections/sale')).toBe('/collections/summer');
  });

  it('are imported, replaced, searched and deleted', async () => {
    const rows = Array.from({ length: 1_200 }, (_, n) => `/shop/${String(n)}.html,/collections`);
    const imported = await admin('POST', '/redirects/import', {
      csv: ['from,to', ...rows, 'nope,/x'].join('\n'),
    });
    expect(imported.body).toMatchObject({ created: 1_200, updated: 0 });
    expect(imported.body.problems).toHaveLength(1);
    const again = await admin('POST', '/redirects/import', { csv: '/shop/7.html;/pages/seven' });
    expect(again.body).toMatchObject({ created: 0, updated: 1, problems: [] });
    expect(await leadsTo('/shop/7.html?x=1')).toBe('/pages/seven');
    const list = await admin('GET', '/redirects?q=seven');
    expect(list.body.data).toMatchObject([{ from: '/shop/7.html', kind: 'manual' }]);
    const [found] = list.body.data as { id: string }[];
    expect((await admin('DELETE', `/redirects/${String(found?.id)}`)).status).toBe(204);
    expect(await leadsTo('/shop/7.html')).toBeNull();
    const taken = await admin('POST', '/redirects', { from: '/shop/8.html', to: '/' });
    expect(taken.status).toBe(409);
  });
});

describe('alternate templates (THM-010)', () => {
  it('are named by what they show, and reach the storefront with it', async () => {
    const page = await made('/pages', { title: 'Wide', templateSuffix: 'wide', published: true });
    expect((await shop('/pages/wide')).body).toMatchObject({ id: page, templateSuffix: 'wide' });
    const wrong = await admin('POST', '/pages', { title: 'x', templateSuffix: 'No Such' });
    expect(wrong.status).toBe(422);
  });
});

describe('the store’s forms (CNT-006)', () => {
  it('keep a message for the worker to email, and stop a flood', async () => {
    const message = { name: 'Ada', email: 'ada@example.com', message: 'Do you ship to Kiel?' };
    const sent = await shop('/forms/contact', 'POST', message);
    expect(sent.status, sent.text).toBe(202);
    expect(await events('contact_form.submitted')).toBe(1);
    const { rows } = await system.query<{ payload: object; ip_hash: string }>(
      'select payload, ip_hash from tenant.form_submissions where store_id = $1',
      [merchant.storeUuid],
    );
    expect(rows).toMatchObject([{ payload: { name: 'Ada', message: message.message } }]);
    expect(rows[0]?.ip_hash).toMatch(/^[0-9a-f]{64}$/);
    const wrong = await shop('/forms/contact', 'POST', { ...message, email: 'nope' });
    expect(wrong.status).toBe(422);
    const flood = await Promise.all(
      Array.from({ length: 8 }, () => shop('/forms/contact', 'POST', message)),
    );
    expect(flood.filter(({ status }) => status === 429).length).toBeGreaterThanOrEqual(3);
  });

  it('record consent for a new customer and for one the store knows', async () => {
    const known = await admin('POST', '/customers', { email: 'known@example.com' });
    expect(known.status, known.text).toBe(201);
    for (const email of ['Known@example.com', 'new@example.com']) {
      const reply = await shop('/forms/newsletter', 'POST', { email });
      expect(reply.status, reply.text).toBe(202);
      expect(reply.text).toBe('');
    }
    const { rows } = await system.query(
      `select email, accepts_email_marketing as accepted, marketing_consent_source as source
         from tenant.customers where store_id = $1 order by email`,
      [merchant.storeUuid],
    );
    expect(rows).toEqual([
      { email: 'known@example.com', accepted: true, source: 'newsletter' },
      { email: 'new@example.com', accepted: true, source: 'newsletter' },
    ]);
  });
});
