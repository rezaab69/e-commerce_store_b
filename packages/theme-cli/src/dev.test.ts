// The preview over HTTP, as a browser asks for it, on the starter with the sample store.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type DevServer, startDev } from './dev.ts';
import { STARTER } from './starter.ts';

const lines: string[] = [];
let server: DevServer;

beforeAll(async () => {
  server = await startDev({
    folder: STARTER,
    port: 0,
    store: null,
    print: (line) => lines.push(line),
  });
}, 60_000);
afterAll(async () => {
  await server.close();
});

const page = async (path: string, init?: RequestInit) => {
  const response = await fetch(new URL(path, server.url), init);
  return { status: response.status, html: await response.text(), headers: response.headers };
};

describe('the preview', { timeout: 60_000 }, () => {
  it.each([
    ['/', 200, 'Lamp Works'],
    ['/collections', 200, '/collections/lighting'],
    ['/collections/lighting', 200, '/products/'],
    ['/search?q=lamp', 200, 'type="search"'],
    ['/cart', 200, 'role="status"'],
    ['/password', 200, 'type="password"'],
    ['/products/no-such-product', 404, 'type="search"'],
  ])('shows %s', async (path, status, part) => {
    const shown = await page(path);

    expect(shown.status).toBe(status);
    expect(shown.html).toContain(part);
    expect(lines).toEqual([]);
  });

  it('shows a product of the sample store with its form and its price', async () => {
    const { html } = await page('/collections/lighting');
    const product = /href="(\/products\/[^"]+)"/.exec(html)?.[1] ?? '';
    const shown = await page(product);

    expect(shown.html).toContain('action="/cart/add"');
    expect(shown.html).toMatch(/\$\d/);
  });

  it('gives the browser a script that takes over', async () => {
    const { html } = await page('/');
    const script = /<script type="module" src="(\/@sb-theme[^"]+)"/.exec(html)?.[1] ?? '';
    const answer = await page(script);

    expect(answer.status).toBe(200);
    expect(answer.html).toContain('start(theme)');
  });

  it('changes the language and the look, and stays on the page', async () => {
    const answer = await page('/@sb-theme/view', {
      method: 'POST',
      redirect: 'manual',
      headers: { referer: `${server.url}cart` },
      body: new URLSearchParams({ 'sb-locale': 'fa', 'sb-style': 'night' }),
    });
    expect(answer.status).toBe(303);
    expect(answer.headers.get('location')).toBe('/cart');
    const cookie = answer.headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; ');
    const { html } = await page('/cart', { headers: { cookie } });

    expect(html).toContain('lang="fa" dir="rtl"');
    expect(html).toContain('سبد خرید');
    expect(html).toContain('--sb-color-background:#18181b');
  });

  it('keeps a cart, as a store does', async () => {
    const { html } = await page('/collections/lighting');
    const product = await page(/href="(\/products\/[^"]+)"/.exec(html)?.[1] ?? '');
    const variantId = /name="id"[^>]*?value="([^"]+)"|<option value="([^"]+)"/
      .exec(product.html)
      ?.slice(1)
      .find(Boolean);
    const ask = async (path: string, body?: object) => {
      const response = await fetch(new URL(path, server.url), {
        method: body === undefined ? 'GET' : 'POST',
        headers: { 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return response.json() as Promise<{ cart: { itemCount: number; lines: { id: string }[] } }>;
    };

    const { cart } = await ask('/cart/add', { variantId, quantity: 2 });
    expect(cart.itemCount).toBe(2);
    const changed = await ask('/cart/change', { lineId: cart.lines[0]?.id, quantity: 0 });
    expect(changed.cart.lines).toEqual([]);
  });

  it('takes a form without a script, and suggests nothing for the sample store', async () => {
    const form = await page('/cart/note', {
      method: 'POST',
      body: new URLSearchParams({ note: 'Ring twice' }),
    });
    expect(JSON.parse(form.html)).toMatchObject({ cart: { note: 'Ring twice' } });

    const suggested = await page('/search/suggest?q=lamp');
    expect(JSON.parse(suggested.html)).toMatchObject({ query: 'lamp', products: [] });
  });

  it('answers a request it cannot read with the reason, tells it, and goes on', async () => {
    const headers = { 'content-type': 'application/json' };
    const broken = await page('/cart/add', { method: 'POST', headers, body: '{' });
    expect(broken.status).toBe(500);
    expect(broken.html).toContain('SyntaxError');

    const large = await page('/cart/add', { method: 'POST', headers, body: ' '.repeat(100_001) });
    expect(large.html).toContain('The request is too large');
    expect(lines.splice(0)).toHaveLength(2);
    expect((await page('/cart/data')).status).toBe(200);
  });
});
