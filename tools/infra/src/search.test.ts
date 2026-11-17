import { describe, expect, it } from 'vitest';
import { SEARCH_KEY, bootstrapSearch } from './search.ts';

interface Call {
  readonly url: string;
  readonly method: string;
  readonly authorization: string | null;
  readonly body: unknown;
}

function fakeFetch(responses: Response[]): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fn = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({
      url: input instanceof Request ? input.url : input.toString(),
      method: init?.method ?? 'GET',
      authorization: new Headers(init?.headers).get('authorization'),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    const next = responses.shift();
    return next === undefined
      ? Promise.reject(new Error('unexpected request'))
      : Promise.resolve(next);
  };
  return { fetch: fn, calls };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const BASE = 'http://localhost:7700';
const KEY_URL = `${BASE}/keys/${SEARCH_KEY.uid}`;
const stored = {
  uid: SEARCH_KEY.uid,
  key: 'derived-from-uid-and-master-key',
  name: SEARCH_KEY.name,
  description: SEARCH_KEY.description,
  actions: [...SEARCH_KEY.actions],
  indexes: [...SEARCH_KEY.indexes],
  expiresAt: null,
  createdAt: '2026-11-16T00:00:00Z',
  updatedAt: '2026-11-16T00:00:00Z',
};

describe('bootstrapSearch', () => {
  it('creates the application key when it does not exist', async () => {
    const { fetch, calls } = fakeFetch([
      json(404, { code: 'api_key_not_found' }),
      json(201, stored),
    ]);
    await expect(bootstrapSearch(fetch, BASE, 'master-key-0123456')).resolves.toEqual({
      key: 'derived-from-uid-and-master-key',
      outcome: 'created',
    });
    expect(calls).toEqual([
      { url: KEY_URL, method: 'GET', authorization: 'Bearer master-key-0123456', body: undefined },
      {
        url: `${BASE}/keys`,
        method: 'POST',
        authorization: 'Bearer master-key-0123456',
        body: { ...SEARCH_KEY },
      },
    ]);
  });

  it('leaves a matching key alone, whatever the order of its actions', async () => {
    const { fetch, calls } = fakeFetch([
      json(200, { ...stored, actions: [...SEARCH_KEY.actions].reverse() }),
    ]);
    await expect(bootstrapSearch(fetch, BASE, 'master-key-0123456')).resolves.toEqual({
      key: 'derived-from-uid-and-master-key',
      outcome: 'unchanged',
    });
    expect(calls).toHaveLength(1);
  });

  it('replaces a key whose permissions differ, which keeps its value', async () => {
    const { fetch, calls } = fakeFetch([
      json(200, { ...stored, actions: ['search'] }),
      new Response(null, { status: 204 }),
      json(201, stored),
    ]);
    await expect(bootstrapSearch(fetch, BASE, 'master-key-0123456')).resolves.toEqual({
      key: 'derived-from-uid-and-master-key',
      outcome: 'replaced',
    });
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      `GET ${KEY_URL}`,
      `DELETE ${KEY_URL}`,
      `POST ${BASE}/keys`,
    ]);
  });

  it('replaces a key with an expiry date', async () => {
    const { fetch } = fakeFetch([
      json(200, { ...stored, expiresAt: '2027-01-01T00:00:00Z' }),
      new Response(null, { status: 204 }),
      json(201, stored),
    ]);
    await expect(bootstrapSearch(fetch, BASE, 'master-key-0123456')).resolves.toMatchObject({
      outcome: 'replaced',
    });
  });

  it('fails on an answer it does not expect, quoting the answer', async () => {
    const { fetch } = fakeFetch([json(401, { message: 'The provided API key is invalid.' })]);
    await expect(bootstrapSearch(fetch, BASE, 'wrong-master-key')).rejects.toThrow(
      'Meilisearch answered 401 when reading the application key: {"message":"The provided API key is invalid."}',
    );
  });

  it('fails when the key cannot be created or deleted', async () => {
    const creating = fakeFetch([json(404, {}), json(400, { message: 'bad' })]);
    await expect(bootstrapSearch(creating.fetch, BASE, 'master-key-0123456')).rejects.toThrow(
      'Meilisearch answered 400 when creating the application key',
    );
    const deleting = fakeFetch([json(200, { ...stored, indexes: ['products'] }), json(500, {})]);
    await expect(bootstrapSearch(deleting.fetch, BASE, 'master-key-0123456')).rejects.toThrow(
      'Meilisearch answered 500 when replacing the application key',
    );
  });
});
