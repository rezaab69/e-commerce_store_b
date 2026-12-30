import { InvariantError } from '@sb/core';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { buildOpenApiDocument, buildOpenApiDocuments } from './openapi.ts';
import { Problem } from './problem.ts';
import { defineRoute, type RouteContract } from './route.ts';
import { ROUTE_CONTRACTS } from './routes.ts';

const options = { version: '1.2.3' };

/** Every `$ref` in the document, which must all point at a component that exists. */
function refsOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(refsOf);
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) =>
    key === '$ref' && typeof child === 'string' ? [child] : refsOf(child),
  );
}

function componentNames(document: Readonly<Record<string, unknown>>): string[] {
  const components = document.components as { schemas: Record<string, unknown> };
  return Object.keys(components.schemas);
}

const Settings = z
  .object({ limit: z.int().min(1).default(25), label: z.string() })
  .meta({ id: 'Settings' });

const updateSettings = defineRoute({
  operationId: 'updateSettings',
  surface: 'admin',
  method: 'PUT',
  path: '/admin/v1/stores/{storeId}/settings',
  summary: 'Replace the settings',
  permission: 'settings:write',
  audit: 'settings.changed',
  params: z.object({ storeId: z.string().meta({ description: 'The store.' }) }),
  query: z.object({ dryRun: z.stringbool().optional(), reason: z.string() }),
  body: Settings,
  responses: { 200: Settings, 401: Problem, 403: Problem, 404: Problem, 422: Problem },
});

describe('buildOpenApiDocument', () => {
  it('documents the system routes as OpenAPI 3.1', () => {
    const document = buildOpenApiDocument('system', ROUTE_CONTRACTS, options);

    expect(document).toMatchObject({
      openapi: '3.1.1',
      info: { title: 'StoreBuilder System API', version: '1.2.3' },
      tags: [{ name: 'System' }],
      paths: {
        '/healthz': {
          get: {
            operationId: 'getHealth',
            summary: 'Liveness',
            tags: ['System'],
            responses: {
              200: {
                description: 'OK',
                content: {
                  'application/json': { schema: { $ref: '#/components/schemas/Health' } },
                },
              },
              default: {
                content: {
                  'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } },
                },
              },
            },
          },
        },
        '/readyz': {
          get: {
            responses: {
              200: { description: 'OK' },
              503: {
                description: 'Service Unavailable',
                content: {
                  'application/json': { schema: { $ref: '#/components/schemas/Readiness' } },
                },
              },
            },
          },
        },
        '/version': { get: { operationId: 'getVersion' } },
      },
    });
    expect(componentNames(document).toSorted()).toEqual([
      'FieldIssue',
      'Health',
      'Problem',
      'Readiness',
      'ReadinessCheck',
      'Version',
    ]);
  });

  it('leaves no local definitions and no dangling references', () => {
    const document = buildOpenApiDocument('system', ROUTE_CONTRACTS, options);
    const names = componentNames(document);

    expect(JSON.stringify(document)).not.toContain('$defs');
    expect(JSON.stringify(document)).not.toContain('"$schema"');
    for (const ref of refsOf(document)) {
      expect(names).toContain(ref.replace('#/components/schemas/', ''));
    }
  });

  it('documents parameters, the request body and problem responses', () => {
    const document = buildOpenApiDocument('admin', [updateSettings], options);
    const operation = (document.paths as Record<string, Record<string, unknown>>)[
      '/admin/v1/stores/{storeId}/settings'
    ]?.put;

    expect(operation).toMatchObject({
      operationId: 'updateSettings',
      tags: ['Admin API'],
      parameters: [
        {
          name: 'storeId',
          in: 'path',
          required: true,
          schema: { type: 'string', description: 'The store.' },
        },
        { name: 'dryRun', in: 'query', required: false },
        { name: 'reason', in: 'query', required: true, schema: { type: 'string' } },
      ],
      requestBody: {
        required: true,
        content: { 'application/json': { schema: { $ref: '#/components/schemas/SettingsInput' } } },
      },
      responses: {
        200: {
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Settings' } } },
        },
        404: {
          content: {
            'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } },
          },
        },
      },
    });
  });

  it('names the input form of a schema apart when it differs from the output form', () => {
    const document = buildOpenApiDocument('admin', [updateSettings], options);
    const schemas = (document.components as { schemas: Record<string, { required?: string[] }> })
      .schemas;

    expect(schemas.Settings?.required).toEqual(['limit', 'label']);
    expect(schemas.SettingsInput?.required).toEqual(['label']);
  });

  it('uses one component for a schema whose input and output forms agree', () => {
    // A strict object without defaults has the same JSON Schema as input and as output.
    const Tag = z.strictObject({ name: z.string() }).meta({ id: 'Tag' });
    const createTag = defineRoute({
      operationId: 'createTag',
      surface: 'admin',
      method: 'POST',
      path: '/admin/v1/tags',
      summary: 'Create a tag',
      permission: 'account',
      audit: 'tag.changed',
      body: Tag,
      responses: { 201: Tag },
    });

    const document = buildOpenApiDocument('admin', [createTag], options);

    expect(componentNames(document)).toEqual(['Tag', 'Problem', 'FieldIssue']);
    expect(JSON.stringify(document)).toContain(
      '"requestBody":{"required":true,"content":{"application/json":{"schema":{"$ref":"#/components/schemas/Tag"}',
    );
  });

  it('marks an optional request body as not required', () => {
    const route = defineRoute({
      operationId: 'touch',
      surface: 'admin',
      method: 'POST',
      path: '/admin/v1/touch',
      summary: 'Touch',
      permission: 'account',
      audit: 'touch.changed',
      body: z.object({ note: z.string() }).optional(),
      responses: { 204: null },
    });

    const document = buildOpenApiDocument('admin', [route], options);

    expect(JSON.stringify(document)).toContain('"requestBody":{"required":false');
    expect(JSON.stringify(document)).toContain('"204":{"description":"No Content"}');
  });

  // Every admin route's schemas: seconds on a busy runner with coverage on.
  it('documents only the routes of the requested surface', { timeout: 30_000 }, () => {
    const document = buildOpenApiDocument('admin', [...ROUTE_CONTRACTS, updateSettings], options);

    const paths = Object.keys(document.paths as object);
    expect(paths).toContain('/admin/v1/stores/{storeId}/settings');
    expect(paths.every((path) => path.startsWith('/admin/v1/'))).toBe(true);
    expect(paths).not.toContain('/healthz');
    expect(paths).not.toContain('/auth/v1/login');
    expect(JSON.stringify(document.paths)).toContain('"x-permission":"settings:write"');
    expect(JSON.stringify(document.paths)).toContain('"x-audit":"settings.changed"');
  });

  it('rejects two schemas that claim the same id', () => {
    const First = z.object({ a: z.string() }).meta({ id: 'Clash' });
    const Second = z.object({ b: z.string() }).meta({ id: 'Clash' });
    const routes: RouteContract[] = [
      defineRoute({
        operationId: 'first',
        surface: 'admin',
        method: 'GET',
        path: '/admin/v1/first',
        summary: 'First',
        permission: 'account',
        responses: { 200: First },
      }),
      defineRoute({
        operationId: 'second',
        surface: 'admin',
        method: 'GET',
        path: '/admin/v1/second',
        summary: 'Second',
        permission: 'account',
        responses: { 200: Second },
      }),
    ];

    expect(() => buildOpenApiDocument('admin', routes, options)).toThrow(/Clash/);
  });

  it('rejects a schema that JSON cannot represent', () => {
    const route = defineRoute({
      operationId: 'when',
      surface: 'admin',
      method: 'GET',
      path: '/admin/v1/when',
      summary: 'When',
      permission: 'account',
      responses: { 200: z.object({ at: z.date() }) },
    });

    expect(() => buildOpenApiDocument('admin', [route], options)).toThrow(/Date/);
  });

  it('rejects a repeated operation ID or route', () => {
    const route = ROUTE_CONTRACTS[0];

    expect(route).toBeDefined();
    if (route === undefined) return;
    expect(() => buildOpenApiDocument('system', [route, route], options)).toThrow(InvariantError);
    expect(() =>
      buildOpenApiDocument('system', [route, { ...route, operationId: 'other' }], options),
    ).toThrow(/twice/);
  });
});

// They describe every route there is, which takes seconds on a busy machine.
describe('what a public document says', { timeout: 30_000 }, () => {
  const documents = buildOpenApiDocuments(ROUTE_CONTRACTS, { version: '1' });

  it('names no requirement, work package or specification of ours', () => {
    const { admin, storefront } = documents;
    const texts = JSON.stringify([admin, storefront], (key, value: unknown) =>
      key === 'examples' || key === 'pattern' ? undefined : value,
    );
    expect(
      texts.match(/[^"]{0,40}(?:\b[A-Z]{2,4}-\d{3}\b|\bP\d+-WP\d+|\bADR-\d+| §\d)[^"]{0,20}/g) ??
        [],
    ).toEqual([]);
  });

  it('says how a program proves itself on each surface', () => {
    expect(documents.storefront).toMatchObject({
      components: { securitySchemes: { publishableKey: { in: 'header' } } },
      paths: { '/storefront/v1/store': { get: { security: [{ publishableKey: [] }] } } },
    });
    expect(documents.admin).toMatchObject({
      components: { securitySchemes: { apiToken: { scheme: 'bearer' } } },
    });
  });
});

describe('buildOpenApiDocuments', { timeout: 30_000 }, () => {
  it('builds one document per surface that has routes', () => {
    const documents = buildOpenApiDocuments([...ROUTE_CONTRACTS, updateSettings], options);

    // The registered system and auth routes, plus the admin route of this test.
    expect(Object.keys(documents)).toEqual([
      'system',
      'auth',
      'admin',
      'storefront',
      'platform',
      'webhooks',
      'oauth',
    ]);
  });
});
