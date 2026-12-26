import { ApiError } from '@sb/api-client';
import { describe, expect, it, vi } from 'vitest';

import { accessOfCookies, doorResponse, opens } from './access.ts';

const NOW = new Date('2026-12-24T12:00:00.000Z');

function post(body: string, headers: Record<string, string> = {}): Request {
  return new Request('https://lamps.example/password/open', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'sec-fetch-site': 'same-origin',
      ...headers,
    },
    body,
  });
}

const refusal = (status: number) =>
  Promise.reject(new ApiError('http', { status, message: 'Refused' } as never));

describe('the door of a store that is not open (TEN-007)', () => {
  it('gives a visitor with the password the store’s access key', async () => {
    const openStorefront = vi.fn(() => Promise.resolve({ accessKey: 'key' }));
    const onFailure = vi.fn();
    const scope = { api: { openStorefront }, now: NOW, secure: true, onFailure };
    const response = await doorResponse({ ...scope, request: post('password=open+up') });
    expect(openStorefront).toHaveBeenCalledWith({ body: { password: 'open up' } });
    expect([response.status, response.headers.get('location')]).toEqual([303, '/']);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const cookie = response.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(
      /^__Host-sb_access=key; Max-Age=2592000; .*HttpOnly; SameSite=Lax; Secure/,
    );
    expect(accessOfCookies(cookie, true)).toBe('key');
  });

  it('leads back to the page for a wrong one, and says no more after too many', async () => {
    const onFailure = vi.fn();
    const answer = async (status: number, body = 'password=x') =>
      doorResponse({
        api: { openStorefront: () => refusal(status) },
        now: NOW,
        secure: false,
        onFailure,
        request: post(body),
      });
    for (const status of [403, 422, 429]) {
      const response = await answer(status);
      expect(response.headers.get('location')).toBe('/password?wrong=1');
      expect(response.headers.get('set-cookie')).toBeNull();
    }
    expect((await answer(403, '')).headers.get('location')).toBe('/password?wrong=1');
    expect(onFailure).not.toHaveBeenCalled();
    expect((await answer(500)).status).toBe(503);
    expect(onFailure).toHaveBeenCalledOnce();
  });

  it('takes the form from a page of the store alone', async () => {
    const response = await doorResponse({
      api: { openStorefront: () => refusal(403) },
      now: NOW,
      secure: true,
      onFailure: vi.fn(),
      request: post('password=x', { 'sec-fetch-site': 'same-site' }),
    });
    expect(response.status).toBe(403);
  });

  it('opens with the store’s own key alone', () => {
    expect([opens('key', 'key'), opens('other', 'key'), opens('kex', 'key')]).toEqual([
      true,
      false,
      false,
    ]);
    expect(opens(null, 'key')).toBe(false);
  });
});
