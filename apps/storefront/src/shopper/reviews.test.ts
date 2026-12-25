import { parseKeyRing } from '@sb/contracts/signed-token';
import { createFormatters } from '@sb/i18n';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createReviewsApi } from '../data/reviews-api.ts';
import { translatorFor } from '../i18n.ts';
import { reviewsResponse } from './reviews.ts';

const TOKEN = 'a'.repeat(43);
const LAMP = 'prod_01h455vb4pex5vsknk084sn02q';
const SHADE = 'prod_01h455vb4pex5vsknk084sn03q';
const ADDRESS = `http://lamps.example/orders/${TOKEN}/reviews`;

const item = (productId: string, title: string, review: object | null = null) => ({
  productId,
  title,
  image: null,
  review,
});
const written = {
  rating: 4,
  title: 'Bright',
  body: 'Warm </textarea><script>alert(1)</script>',
  authorName: 'Ada',
  status: 'pending',
};
const problem = (status: number, errors: readonly object[] = []) =>
  Response.json(
    {
      type: 'about:blank',
      title: 'x',
      status,
      code:
        { 404: 'not_found', 422: 'validation_error', 429: 'rate_limited' }[status] ??
        'internal_error',
      detail: 'x',
      requestId: 'r',
      errors,
      meta: {},
    },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

async function ask({
  items = [item(LAMP, 'Lamp'), item(SHADE, 'Shade')],
  answer,
  query = '',
  body,
  headers = { 'sec-fetch-site': 'same-origin' },
}: {
  readonly items?: readonly object[] | Response;
  readonly answer?: Response;
  readonly query?: string;
  readonly body?: Record<string, string>;
  readonly headers?: Record<string, string>;
} = {}) {
  const asked: { method: string; path: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', (input: string | URL, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    asked.push({
      method,
      path: new URL(String(input)).pathname,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
    });
    const list = items instanceof Response ? items : Response.json({ data: items });
    return Promise.resolve(
      method === 'PUT' ? (answer ?? Response.json(item(LAMP, 'Lamp', written))) : list,
    );
  });
  const failures: unknown[] = [];
  const response = await reviewsResponse({
    request: new Request(`${ADDRESS}${query}`, {
      headers,
      ...(body === undefined ? {} : { method: 'POST', body: new URLSearchParams(body).toString() }),
    }),
    orderToken: TOKEN,
    api: createReviewsApi({
      baseUrl: 'http://api.example',
      keys: parseKeyRing(`local:${'ab'.repeat(32)}`),
      storeId: 'store_01jcz7k2n4p6q8r0s2t4v6w8xy',
      shopperIp: '203.0.113.7',
      clock: { now: () => new Date('2026-12-25T10:00:00.000Z') },
    }),
    look: {
      storeName: 'Lamps',
      countryCode: 'DE',
      locale: 'en',
      t: translatorFor('en'),
      formatters: createFormatters({ locale: 'en', timeZone: 'UTC' }),
      policies: [],
      variables: {},
      fontFaces: '',
    },
    onFailure: (error) => failures.push(error),
  });
  return { response, page: await response.text(), asked, failures };
}

const FORM = { productId: LAMP, rating: '5', title: '', body: 'One\r\nTwo', authorName: 'Ada' };

describe('the page on which a shopper reviews an order (CAT-011)', () => {
  it('has a form for each product, with what was written before', async () => {
    const { response, page } = await ask({
      items: [item(LAMP, 'Lamp', written), item(SHADE, 'Shade')],
    });
    expect(response.status).toBe(200);
    expect(page.match(/<form method="post">/g)).toHaveLength(2);
    expect(page).toContain('value="4" required checked');
    expect(page).toContain('The store reads your review before others see it.');
    // A shopper's words stay words.
    expect(page).not.toContain('<script>');
    // The address opens the order: no other page is told of it.
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    // Every field of the page has an identifier of its own.
    const ids = [...page.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('sends a review and says so after the page has loaded again', async () => {
    const { response, asked } = await ask({ body: FORM });
    expect(asked).toEqual([
      {
        method: 'PUT',
        path: `/storefront/v1/orders/${TOKEN}/reviews/${LAMP}`,
        body: { rating: 5, title: '', body: 'One\nTwo', authorName: 'Ada' },
      },
    ]);
    expect([response.status, response.headers.get('location')]).toEqual([303, `?done=${LAMP}`]);

    const items = [item(LAMP, 'Lamp', written)];
    expect((await ask({ items, query: `?done=${LAMP}` })).page).toContain('role="status"');
    // The address of the page cannot claim what was not written.
    expect((await ask({ query: `?done=${LAMP}` })).page).not.toContain('role="status"');
  });

  it('keeps what was typed when something is missing', async () => {
    const { response, page } = await ask({
      answer: problem(422, [
        { path: 'rating', code: 'too_small', message: 'x' },
        { path: 'authorName', code: 'too_small', message: 'x' },
      ]),
      body: { ...FORM, rating: '', authorName: '' },
    });
    expect(response.status).toBe(422);
    expect(page).toContain('Choose a rating.');
    expect(page).toContain('One\r\nTwo</textarea>');
    expect((await ask({ answer: problem(429), body: FORM })).page).toContain('role="alert"');
  });

  it('says when there is nothing to review, and nothing of an order nobody has', async () => {
    expect((await ask({ items: [] })).page).toContain('nothing to review yet');
    const { response } = await ask({ items: problem(404) });
    expect(response.status).toBe(404);
  });

  it('takes nothing from another site, and asks to try again when the API fails', async () => {
    const elsewhere = await ask({ body: FORM, headers: {} });
    expect([elsewhere.response.status, elsewhere.asked]).toEqual([403, []]);
    const { response, failures } = await ask({ items: problem(500) });
    expect([response.status, failures.length]).toEqual([503, 1]);
  });
});
