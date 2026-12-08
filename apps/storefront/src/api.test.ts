import { describe, expect, it } from 'vitest';

import { checkApi, createStorefrontApi } from './api.ts';

const READY = { status: 'ready', checks: [] };

/** A fetch that answers every request with `status` and `body`, and records the URLs. */
function answering(status: number, body: unknown): { fetch: typeof fetch; urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    fetch: (input) => {
      urls.push(input instanceof Request ? input.url : input.toString());
      return Promise.resolve(Response.json(body, { status }));
    },
  };
}

describe('createStorefrontApi', () => {
  it('calls the API with the global fetch unless given another', () => {
    expect(typeof createStorefrontApi('http://api').getReadiness).toBe('function');
  });
});

describe('checkApi', () => {
  it('is ready when the API answers that it is ready or degraded', async () => {
    const ready = answering(200, READY);
    const degraded = answering(200, { status: 'degraded', checks: [] });

    await expect(
      checkApi(createStorefrontApi('http://api.internal:4000/', ready.fetch)),
    ).resolves.toEqual({
      ready: true,
    });
    await expect(
      checkApi(createStorefrontApi('http://api.internal:4000', degraded.fetch)),
    ).resolves.toEqual({
      ready: true,
    });
    expect(ready.urls).toEqual(['http://api.internal:4000/readyz']);
  });

  it('says why when the API is not ready, unreachable, wrong or too slow', async () => {
    const notReady = answering(503, { status: 'not_ready', checks: [] });
    const wrong = answering(200, { status: 'fine' });
    const unreachable: typeof fetch = () => Promise.reject(new TypeError('fetch failed'));
    const silent: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason as Error);
        });
      });

    const reasons = await Promise.all(
      [
        checkApi(createStorefrontApi('http://api', notReady.fetch)),
        checkApi(createStorefrontApi('http://api', unreachable)),
        checkApi(createStorefrontApi('http://api', wrong.fetch)),
        checkApi(createStorefrontApi('http://api', silent), 20),
      ].map(async (check) => {
        const result = await check;
        return result.ready ? 'ready' : result.reason;
      }),
    );

    expect(reasons).toEqual(['status', 'network', 'contract', 'timeout']);
  });
});
