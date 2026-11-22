import { defineRoute, getVersion, SYSTEM_ROUTES } from '@sb/contracts';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';

import { ApiError, createApiClient } from './client.ts';

const Thing = z.object({ id: z.string(), name: z.string(), createdAt: z.iso.datetime() });

const listThings = defineRoute({
  operationId: 'listThings',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/things',
  summary: 'List things',
  params: z.object({ storeId: z.string() }),
  query: z.object({
    search: z.string().optional(),
    tag: z.array(z.string()).optional(),
    limit: z.coerce.number().int().optional(),
  }),
  responses: { 200: z.object({ items: z.array(Thing) }), 401: z.unknown(), 404: z.unknown() },
});

const renameThing = defineRoute({
  operationId: 'renameThing',
  surface: 'admin',
  method: 'PATCH',
  path: '/admin/v1/stores/{storeId}/things/{thingId}',
  summary: 'Rename a thing',
  params: z.object({ storeId: z.string(), thingId: z.string() }),
  body: z.object({ name: z.string().min(1) }),
  responses: { 200: Thing, 401: z.unknown(), 404: z.unknown(), 422: z.unknown() },
});

const deleteThing = defineRoute({
  operationId: 'deleteThing',
  surface: 'admin',
  method: 'DELETE',
  path: '/admin/v1/stores/{storeId}/things/{thingId}',
  summary: 'Delete a thing',
  params: z.object({ storeId: z.string(), thingId: z.string() }),
  responses: { 204: null, 401: z.unknown(), 404: z.unknown() },
});

const ROUTES = [listThings, renameThing, deleteThing, getVersion] as const;

interface Recorded {
  readonly url: string;
  readonly init: RequestInit;
}

function fakeFetch(respond: (url: string) => Response): {
  fetch: typeof fetch;
  calls: Recorded[];
} {
  const calls: Recorded[] = [];
  const fetchImpl: typeof fetch = (input, init = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    return Promise.resolve(respond(url));
  };
  return { fetch: fetchImpl, calls };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

const PROBLEM = {
  type: 'https://docs.example.test/errors/validation_error',
  title: 'Validation failed',
  status: 422,
  code: 'validation_error',
  detail: 'The request is invalid.',
  requestId: 'req_1',
  errors: [{ path: 'name', code: 'too_small', message: 'Too short' }],
  meta: {},
};

const THING = { id: 'thg_1', name: 'Lamp', createdAt: '2026-01-01T00:00:00.000Z' };

describe('createApiClient', () => {
  it('calls a route without input and returns the validated success body', async () => {
    const { fetch, calls } = fakeFetch(() =>
      json({ service: 'api', version: '1.2.3', commit: null, extra: 'dropped' }),
    );
    const api = createApiClient(SYSTEM_ROUTES, { baseUrl: 'http://api.test/', fetch });

    const version = await api.getVersion();

    expect(version).toEqual({ service: 'api', version: '1.2.3', commit: null });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://api.test/version');
    expect(calls[0]!.init.method).toBe('GET');
    expect(calls[0]!.init.body).toBeUndefined();
    expect(new Headers(calls[0]!.init.headers).get('accept')).toBe(
      'application/json, application/problem+json',
    );
  });

  it('encodes path parameters and builds the query string, skipping unset values', async () => {
    const { fetch, calls } = fakeFetch(() => json({ items: [THING] }));
    const api = createApiClient(ROUTES, { baseUrl: '/api', fetch });

    const result = await api.listThings({
      params: { storeId: 'sto/1 ü' },
      query: { search: 'a&b', tag: ['x', 'y'], limit: 5 },
    });

    expect(result.items).toEqual([THING]);
    expect(calls[0]!.url).toBe(
      '/api/admin/v1/stores/sto%2F1%20%C3%BC/things?search=a%26b&tag=x&tag=y&limit=5',
    );
  });

  it('sends no query string when no query value is set', async () => {
    const { fetch, calls } = fakeFetch(() => json({ items: [] }));
    const api = createApiClient(ROUTES, { baseUrl: '/api', fetch });

    await api.listThings({ params: { storeId: 'sto_1' } });
    await api.listThings({ params: { storeId: 'sto_1' }, query: { search: undefined } });

    expect(calls.map((call) => call.url)).toEqual([
      '/api/admin/v1/stores/sto_1/things',
      '/api/admin/v1/stores/sto_1/things',
    ]);
  });

  it('sends the body as JSON', async () => {
    const { fetch, calls } = fakeFetch(() => json(THING));
    const api = createApiClient(ROUTES, { baseUrl: '/api', fetch });

    await api.renameThing({ params: { storeId: 's', thingId: 't' }, body: { name: 'Lamp' } });

    expect(calls[0]!.init.method).toBe('PATCH');
    expect(calls[0]!.init.body).toBe('{"name":"Lamp"}');
    expect(new Headers(calls[0]!.init.headers).get('content-type')).toBe('application/json');
  });

  it('returns undefined for a response without a body', async () => {
    const { fetch } = fakeFetch(() => new Response(null, { status: 204 }));
    const api = createApiClient(ROUTES, { baseUrl: '/api', fetch });

    await expect(api.deleteThing({ params: { storeId: 's', thingId: 't' } })).resolves.toBe(
      undefined,
    );
  });

  it('passes the abort signal through', async () => {
    const { fetch, calls } = fakeFetch(() => json({ service: 'api', version: '1', commit: null }));
    const api = createApiClient(SYSTEM_ROUTES, { baseUrl: '/api', fetch });
    const controller = new AbortController();

    await api.getVersion(undefined, { signal: controller.signal });

    expect(calls[0]!.init.signal).toBe(controller.signal);
  });

  it('refuses two routes with the same operation id', () => {
    expect(() => createApiClient([getVersion, getVersion], { baseUrl: '/api' })).toThrow(
      /getVersion/,
    );
  });
});

describe('createApiClient errors', () => {
  it('throws an ApiError with the problem details for any other status', async () => {
    const { fetch } = fakeFetch(() =>
      json(PROBLEM, 422, {
        'content-type': 'application/problem+json',
        'x-request-id': 'req_1',
      }),
    );
    const api = createApiClient(ROUTES, { baseUrl: '/api', fetch });

    const error = await api
      .renameThing({ params: { storeId: 's', thingId: 't' }, body: { name: '' } })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      kind: 'status',
      operationId: 'renameThing',
      status: 422,
      requestId: 'req_1',
      problem: { code: 'validation_error', errors: [{ path: 'name' }] },
    });
  });

  it('leaves the problem empty when the body is not problem details', async () => {
    const { fetch } = fakeFetch(() => new Response('Bad gateway', { status: 502 }));
    const api = createApiClient(SYSTEM_ROUTES, { baseUrl: '/api', fetch });

    await expect(api.getVersion()).rejects.toMatchObject({
      kind: 'status',
      status: 502,
      problem: null,
      requestId: null,
    });
  });

  it('leaves the problem empty when problem details do not match their schema', async () => {
    const { fetch } = fakeFetch(() =>
      json({ title: 'Nope' }, 500, { 'content-type': 'application/problem+json' }),
    );
    const api = createApiClient(SYSTEM_ROUTES, { baseUrl: '/api', fetch });

    await expect(api.getVersion()).rejects.toMatchObject({ status: 500, problem: null });
  });

  it('throws a contract error when the success body does not match the contract', async () => {
    const { fetch } = fakeFetch(() => json({ service: 'api' }));
    const api = createApiClient(SYSTEM_ROUTES, { baseUrl: '/api', fetch });

    const call = api.getVersion();
    await expect(call).rejects.toMatchObject({ kind: 'contract', status: 200 });
    await expect(call).rejects.toThrow(/getVersion.*version/);
  });

  it('throws a contract error when the success body is not JSON', async () => {
    const { fetch } = fakeFetch(() => new Response('<html>', { status: 200 }));
    const api = createApiClient(SYSTEM_ROUTES, { baseUrl: '/api', fetch });

    await expect(api.getVersion()).rejects.toMatchObject({ kind: 'contract' });
  });

  it('throws a network error when no response arrives', async () => {
    const cause = new TypeError('fetch failed');
    const api = createApiClient(SYSTEM_ROUTES, {
      baseUrl: '/api',
      fetch: () => Promise.reject(cause),
    });

    await expect(api.getVersion()).rejects.toMatchObject({
      kind: 'network',
      status: null,
      cause,
    });
  });

  it('rethrows an abort unchanged, so callers can tell cancellation from failure', async () => {
    const abort = new DOMException('The operation was aborted.', 'AbortError');
    const api = createApiClient(SYSTEM_ROUTES, {
      baseUrl: '/api',
      fetch: () => Promise.reject(abort),
    });

    await expect(api.getVersion()).rejects.toBe(abort);
  });
});

describe('createApiClient types', () => {
  it('derives every method from its contract', () => {
    const api = createApiClient(ROUTES, { baseUrl: '/api' });

    expectTypeOf(api.getVersion).returns.resolves.toEqualTypeOf<{
      service: string;
      version: string;
      commit: string | null;
    }>();
    expectTypeOf(api.deleteThing).returns.resolves.toBeUndefined();
    expectTypeOf(api.listThings).parameter(0).toExtend<{
      readonly params: { storeId: string };
    }>();
    expectTypeOf(api.renameThing).parameter(0).toHaveProperty('body');
    expectTypeOf(api).not.toHaveProperty('getHealth');

    const misuses = [
      // @ts-expect-error -- a route with path parameters cannot be called without them.
      () => api.listThings(),
      // @ts-expect-error -- a route declares exactly the parts it takes.
      () => api.getVersion({ body: { name: 'x' } }),
    ];
    expect(misuses).toHaveLength(2);
  });
});
