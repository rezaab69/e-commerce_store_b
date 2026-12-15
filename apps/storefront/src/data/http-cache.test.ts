import { describe, expect, it, vi } from 'vitest';

import { freshnessOf, HttpCache } from './http-cache.ts';

function answer(body: unknown, headers: Record<string, string>, status = 200): Response {
  return new Response(status === 304 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function cacheAt() {
  let now = 0;
  return {
    cache: new HttpCache({ now: () => now, maxEntries: 2, maxBodyLength: 100 }),
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('freshnessOf', () => {
  it('reads how long an answer may be served without asking', () => {
    expect(freshnessOf('private, no-store')).toBeNull();
    expect(freshnessOf('private, no-cache')).toBe(0);
    expect(freshnessOf('private, max-age=30')).toBe(30);
    expect(freshnessOf('Private, Max-Age=30')).toBe(30);
    expect(freshnessOf(null)).toBe(0);
    expect(freshnessOf('max-age=soon')).toBe(0);
  });
});

describe('HttpCache', () => {
  it('serves a fresh answer without asking, until it is no longer fresh', async () => {
    const { cache, advance } = cacheAt();
    const send = vi.fn(() =>
      Promise.resolve(answer({ n: 1 }, { 'cache-control': 'private, max-age=30' })),
    );

    expect(await (await cache.get('k', send)).json()).toEqual({ n: 1 });
    advance(29_999);
    expect(await (await cache.get('k', send)).json()).toEqual({ n: 1 });
    expect(send).toHaveBeenCalledTimes(1);

    advance(1);
    await cache.get('k', send);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('asks again each time for what tags cover, and serves the kept body on 304', async () => {
    const { cache } = cacheAt();
    const tagged = {
      'cache-control': 'private, no-cache',
      etag: 'W/"1"',
      'x-cache-tags': 'store:s,product:p',
    };
    const send = vi
      .fn<(headers: Headers) => Promise<Response>>()
      .mockResolvedValueOnce(answer({ title: 'Lamp' }, tagged))
      .mockResolvedValueOnce(answer(null, { 'cache-control': 'private, no-cache' }, 304));

    await cache.get('k', send);
    const again = await cache.get('k', send);

    expect(send.mock.calls[0]?.[0].get('if-none-match')).toBeNull();
    expect(send.mock.calls[1]?.[0].get('if-none-match')).toBe('W/"1"');
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ title: 'Lamp' });
    expect(again.headers.get('x-cache-tags')).toBe('store:s,product:p');
  });

  it('replaces what it keeps when the answer changed', async () => {
    const { cache } = cacheAt();
    const headers = { 'cache-control': 'private, no-cache', etag: 'W/"1"' };
    const send = vi
      .fn<(headers: Headers) => Promise<Response>>()
      .mockResolvedValueOnce(answer({ v: 1 }, headers))
      .mockResolvedValueOnce(answer({ v: 2 }, { ...headers, etag: 'W/"2"' }))
      .mockResolvedValueOnce(answer(null, {}, 304));

    await cache.get('k', send);
    expect(await (await cache.get('k', send)).json()).toEqual({ v: 2 });
    expect(await (await cache.get('k', send)).json()).toEqual({ v: 2 });
    expect(send.mock.calls[2]?.[0].get('if-none-match')).toBe('W/"2"');
  });

  it('never keeps a draft, an error, or an answer too large', async () => {
    for (const reply of [
      () => answer({ draft: true }, { 'cache-control': 'private, no-store', etag: 'W/"d"' }),
      () => answer({ title: 'Not found' }, { 'cache-control': 'no-store' }, 404),
      () => answer({ big: 'x'.repeat(200) }, { 'cache-control': 'private, max-age=30' }),
    ]) {
      const { cache } = cacheAt();
      const send = vi.fn<(headers: Headers) => Promise<Response>>(() => Promise.resolve(reply()));
      await cache.get('k', send);
      await cache.get('k', send);
      expect(send).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[1]?.[0].get('if-none-match')).toBeNull();
    }
  });

  it('gives a failure back as it came, and forgets what it kept', async () => {
    const { cache } = cacheAt();
    const send = vi
      .fn<(headers: Headers) => Promise<Response>>()
      .mockResolvedValueOnce(answer({ v: 1 }, { 'cache-control': 'no-cache', etag: 'W/"1"' }))
      .mockResolvedValueOnce(answer({ title: 'Gone' }, {}, 404))
      .mockResolvedValueOnce(answer({ v: 3 }, { 'cache-control': 'no-cache' }));

    await cache.get('k', send);
    expect((await cache.get('k', send)).status).toBe(404);
    await cache.get('k', send);
    expect(send.mock.calls[2]?.[0].get('if-none-match')).toBeNull();
  });

  it('keeps answers apart by key, and at most its number of them', async () => {
    const { cache } = cacheAt();
    const send = (body: string) =>
      vi.fn(() => Promise.resolve(answer(body, { 'cache-control': 'max-age=60' })));
    const [a, b, c] = [send('a'), send('b'), send('c')];

    await cache.get('a', a);
    await cache.get('b', b);
    expect(await (await cache.get('a', a)).json()).toBe('a');
    await cache.get('c', c);
    await cache.get('b', b);

    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);
  });
});
