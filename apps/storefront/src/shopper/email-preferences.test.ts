import { parseKeyRing } from '@sb/contracts/signed-token';
import { createFormatters } from '@sb/i18n';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createPreferencesApi } from '../data/preferences-api.ts';
import { translatorFor } from '../i18n.ts';
import { preferencesResponse } from './email-preferences.ts';

const TOKEN = `${'a'.repeat(22)}.${'b'.repeat(43)}`;
const ADDRESS = `http://lamps.example/email-preferences/${TOKEN}`;
const NOW = new Date('2026-12-25T10:00:00.000Z');

const preferences = (marketing: boolean) => Response.json({ email: 'a…@example.test', marketing });
const problem = (status: number) =>
  Response.json(
    {
      type: 'about:blank',
      title: 'x',
      status,
      code: status === 404 ? 'not_found' : 'internal_error',
      detail: 'x',
      requestId: 'r',
      errors: [],
      meta: {},
    },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

async function ask(
  answer: Response,
  {
    token = TOKEN,
    query = '',
    body,
    headers = { 'sec-fetch-site': 'same-origin' },
  }: {
    readonly token?: string;
    readonly query?: string;
    readonly body?: string;
    readonly headers?: Record<string, string>;
  } = {},
) {
  const asked: { method: string; path: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', (input: string | URL, init: RequestInit = {}) => {
    asked.push({
      method: init.method ?? 'GET',
      path: new URL(String(input)).pathname,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
    });
    return Promise.resolve(answer);
  });
  const failures: unknown[] = [];
  const response = await preferencesResponse({
    request: new Request(`${ADDRESS}${query}`, {
      headers,
      ...(body === undefined ? {} : { method: 'POST', body }),
    }),
    token,
    api: createPreferencesApi({
      baseUrl: 'http://api.example',
      keys: parseKeyRing(`local:${'ab'.repeat(32)}`),
      storeId: 'store_01jcz7k2n4p6q8r0s2t4v6w8xy',
      shopperIp: '203.0.113.7',
      clock: { now: () => NOW },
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

describe('the link of a marketing email (MKT-003)', () => {
  it('shows what the reader is sent, and changes nothing by being opened', async () => {
    const { response, page, asked } = await ask(preferences(true));

    expect(response.status).toBe(200);
    expect(page).toContain('a…@example.test');
    expect(page).toContain('name="marketing" value="off"');
    expect(page).not.toContain('role="status"');
    expect(asked.map(({ method }) => method)).toEqual(['GET']);
    // The address opens the page: no other page is told of it, and nothing keeps it.
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('unsubscribes with one button, and offers the way back', async () => {
    const posted = await ask(preferences(false), { body: 'marketing=off' });
    expect(posted.asked).toEqual([
      {
        method: 'PUT',
        path: `/storefront/v1/email-preferences/${TOKEN}`,
        body: { marketing: false },
      },
    ]);
    expect(posted.response.status).toBe(303);
    expect(posted.response.headers.get('location')).toBe('?done=1');

    const { page } = await ask(preferences(false), { query: '?done=1' });
    expect(page).toContain('role="status"');
    expect(page).toContain('value="on"');
  });

  it('takes a mail program’s one click, which can only unsubscribe', async () => {
    const { response, asked } = await ask(preferences(false), {
      body: 'List-Unsubscribe=One-Click',
      headers: {},
    });
    expect(response.status).toBe(200);
    expect(asked[0]?.body).toEqual({ marketing: false });

    const elsewhere = await ask(preferences(true), { body: 'marketing=on', headers: {} });
    expect(elsewhere.response.status).toBe(403);
    expect(elsewhere.asked).toEqual([]);
  });

  it('says so when the link is nobody’s', async () => {
    for (const { response, page } of [
      await ask(problem(404)),
      await ask(preferences(true), { token: 'made-up' }),
    ]) {
      expect(response.status).toBe(404);
      expect(page).toContain('This link does not work');
    }
  });

  it('asks to try again when the API does not answer, and refuses a long body', async () => {
    const { response, failures } = await ask(problem(500));
    expect(response.status).toBe(503);
    expect(failures).toHaveLength(1);
    expect((await ask(preferences(true), { body: 'x'.repeat(2_000) })).response.status).toBe(413);
  });
});
