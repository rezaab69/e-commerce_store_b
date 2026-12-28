import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { generatedFiles } from './generated.ts';
import { typeOf, typesOf } from './openapi-types.ts';

const flat = (text: string) => text.replaceAll(/\s+/g, ' ');

describe('typeOf', () => {
  it.each([
    [{ type: 'string', pattern: '^a', maxLength: 3 }, 'string'],
    [{ type: 'integer', minimum: 1 }, 'number'],
    [{ type: ['string', 'null'] }, '(string | null)'],
    [{ enum: ['a', 'b', 1] }, '("a" | "b" | 1)'],
    [{ const: 'manual' }, '"manual"'],
    [{ anyOf: [{ type: 'string' }, { type: 'string' }] }, 'string'],
    [{ oneOf: [{ type: 'boolean' }, { type: 'null' }] }, '(boolean | null)'],
    [
      { allOf: [{ $ref: '#/components/schemas/A' }, { type: 'object' }] },
      '(A & { readonly [name: string]: unknown })',
    ],
    [
      { type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'number' }] } },
      'readonly (string | number)[]',
    ],
    [
      { type: 'array', items: { type: 'array', items: { type: 'string' } } },
      'readonly (readonly string[])[]',
    ],
    [
      { type: 'array', prefixItems: [{ type: 'string' }, { type: 'null' }] },
      'readonly [string, null]',
    ],
    [{ type: 'object', properties: {}, additionalProperties: false }, 'Record<string, never>'],
    [
      { type: 'object', additionalProperties: { type: 'number' } },
      '{ readonly [name: string]: number }',
    ],
    [
      {
        type: 'object',
        propertyNames: { enum: ['en', 'fa'] },
        additionalProperties: { type: 'string' },
      },
      'Partial<Readonly<Record<("en" | "fa"), string>>>',
    ],
    [{}, 'unknown'],
  ])('writes %j', (schema, type) => {
    expect(typeOf(schema)).toBe(type);
  });

  it('writes objects with their words, and what may be left out', () => {
    const schema = {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Ends */ here.' },
        'odd-name': { $ref: '#/components/schemas/__schema0' },
      },
      required: ['id'],
    };
    const seen = new Set<string>();
    expect(flat(typeOf(schema, seen))).toBe(
      '{ /** Ends *\\/ here. */ readonly id: string; readonly "odd-name"?: Schema0; }',
    );
    expect([...seen]).toEqual(['__schema0']);
  });

  it('refuses what it does not know instead of guessing', () => {
    expect(() => typeOf({ type: 'object', patternProperties: {} })).toThrow('patternProperties');
    expect(() => typeOf({ type: 'date' })).toThrow('date');
  });
});

describe('typesOf', () => {
  const content = { 'application/json': { schema: { $ref: '#/components/schemas/Thing' } } };
  const document = {
    components: {
      schemas: {
        Thing: { type: 'object', additionalProperties: false },
        Unused: { type: 'string' },
      },
    },
    paths: {
      '/things/{storeId}': {
        post: {
          operationId: 'createThing',
          summary: 'Create a thing',
          deprecated: true,
          'x-sunset': '2027-12-01',
          'x-replaced-by': 'createItem',
          'x-permission': 'products:write',
          security: [{ session: [] }, { apiToken: [] }],
          parameters: [
            { name: 'storeId', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string' } },
            { name: 'X-Other', in: 'header', required: true, schema: { type: 'string' } },
          ],
          requestBody: { required: true, content },
          responses: { 201: { content }, default: {} },
        },
        delete: {
          operationId: 'deleteThing',
          summary: 'For people',
          security: [{ session: [] }],
          responses: { 204: {} },
        },
      },
    },
  };

  it('writes what a client of the scheme can call, and only what that needs', () => {
    const source = typesOf(document, { scheme: 'apiToken', filledIn: ['storeId'] });
    expect(flat(source)).toContain(
      'readonly request: { readonly body: Thing; readonly idempotencyKey?: string; }; readonly response: Thing;',
    );
    expect(source).toContain('@deprecated Stops working on 2027-12-01. Use `createItem`.');
    expect(source).toContain('Needs the permission `products:write`.');
    expect(source).toContain(
      'createThing: {"method":"POST","path":"/things/{storeId}","idempotent":true}',
    );
    expect(source).not.toMatch(/deleteThing|Unused|X-Other/);
  });
});

describe('the generated modules', () => {
  it('are of the contracts as they are now: run `pnpm gen:sdk` after changing one', async () => {
    for (const [name, source] of Object.entries(await generatedFiles())) {
      const file = new URL(`../src/generated/${name}`, import.meta.url);
      expect(readFileSync(file, 'utf8') === source, name).toBe(true);
    }
    // Formatting 300 kB takes its time on a busy machine.
  }, 60_000);
});
