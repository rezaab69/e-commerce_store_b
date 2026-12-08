import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  expandParam,
  LIST_LIMIT_DEFAULT,
  LIST_LIMIT_MAX,
  listOf,
  pageQuery,
  rangeFilter,
  rangeOf,
  searchParam,
  sortOrderOf,
  sortParam,
} from './list.ts';
import { buildOpenApiDocument } from './openapi.ts';
import { parseRouteInput } from './request.ts';
import { defineRoute } from './route.ts';

const Product = z.object({ id: z.string(), title: z.string() });

const query = z.object({
  ...pageQuery,
  sort: sortParam(['updatedAt', 'title'], '-updatedAt'),
  expand: expandParam(['variants', 'media']),
  ...rangeFilter('createdAt', z.iso.date()),
  q: searchParam,
});

const listProducts = defineRoute({
  operationId: 'listProducts',
  surface: 'system',
  method: 'GET',
  path: '/products',
  summary: 'List products',
  query,
  responses: { 200: listOf(Product) },
});

function parse(raw: Record<string, unknown>) {
  return parseRouteInput(listProducts, { params: {}, query: raw, body: undefined });
}

describe('list queries (API design §6.1)', () => {
  it('defaults to the first page of 25, sorted by the default sort, expanding nothing', () => {
    const parsed = parse({});

    expect(parsed).toEqual({
      ok: true,
      value: {
        params: {},
        body: undefined,
        query: {
          limit: LIST_LIMIT_DEFAULT,
          sort: { field: 'updatedAt', direction: 'desc' },
          expand: [],
        },
      },
    });
  });

  it('parses every part of a full query from its string form', () => {
    const parsed = parse({
      limit: '50',
      cursor: 'eyJ2IjpbXX0',
      sort: 'title',
      expand: 'media, variants,media',
      'createdAt[gte]': '2026-01-01',
      'createdAt[lt]': '2026-02-01',
      q: '  linen shirt ',
    });

    expect(parsed.ok && parsed.value.query).toEqual({
      limit: 50,
      cursor: 'eyJ2IjpbXX0',
      sort: { field: 'title', direction: 'asc' },
      expand: ['media', 'variants'],
      'createdAt[gte]': '2026-01-01',
      'createdAt[lt]': '2026-02-01',
      q: 'linen shirt',
    });
    expect(parsed.ok && rangeOf(parsed.value.query, 'createdAt')).toEqual({
      gte: '2026-01-01',
      lt: '2026-02-01',
    });
  });

  it('lists every invalid parameter at once', () => {
    const parsed = parse({
      limit: String(LIST_LIMIT_MAX + 1),
      sort: 'price',
      expand: 'variants,orders',
      'createdAt[gte]': 'yesterday',
      q: '',
    });

    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? [] : parsed.error.issues.map((issue) => issue.path).toSorted()).toEqual([
      'createdAt[gte]',
      'expand[1]',
      'limit',
      'q',
      'sort',
    ]);
  });

  it('refuses a limit below one and a cursor that is empty or too long', () => {
    for (const raw of [
      { limit: '0' },
      { limit: '2.5' },
      { cursor: '' },
      { cursor: 'x'.repeat(513) },
    ]) {
      expect(parse(raw).ok).toBe(false);
    }
  });

  it('reads the sort direction from the leading minus', () => {
    expect(sortOrderOf('createdAt')).toEqual({ field: 'createdAt', direction: 'asc' });
    expect(sortOrderOf('-createdAt')).toEqual({ field: 'createdAt', direction: 'desc' });
  });

  it('leaves out the bounds a query does not set', () => {
    expect(rangeOf({}, 'createdAt')).toEqual({});
  });

  it('documents the parameters by their names and string forms', () => {
    const document = buildOpenApiDocument('system', [listProducts], { version: '1' });
    const operation = (document.paths as Record<string, { get: { parameters: unknown[] } }>)[
      '/products'
    ]?.get;

    const parameters = new Map(
      (operation?.parameters as { name: string; required: boolean; schema: object }[]).map(
        (parameter) => [parameter.name, parameter],
      ),
    );

    expect([...parameters.keys()]).toEqual([
      'limit',
      'cursor',
      'sort',
      'expand',
      'createdAt[gte]',
      'createdAt[gt]',
      'createdAt[lte]',
      'createdAt[lt]',
      'q',
    ]);
    expect(parameters.get('limit')?.required).toBe(false);
    expect(parameters.get('sort')?.schema).toMatchObject({
      enum: ['updatedAt', '-updatedAt', 'title', '-title'],
      default: '-updatedAt',
    });
    expect(parameters.get('expand')?.schema).toMatchObject({ type: 'string' });
    expect(JSON.stringify(document)).toContain('#/components/schemas/PageInfo');
  });
});
