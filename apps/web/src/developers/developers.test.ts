import { readdir } from 'node:fs/promises';

import { API_TOKEN_PERMISSIONS } from '@sb/contracts';
import { ERROR_CODES } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { Article } from '../help/markdown.ts';
import { plainText } from '../help/markdown.ts';
import { GUIDES, guides, isGuide } from './guides.ts';
import { API_NAMES, byTag, type Field, isApiName, referenceOf } from './reference.ts';

const API = 'https://api.example.com';
const ADMIN = 'https://admin.example.com';

const linksOf = ({ blocks }: Article): string[] =>
  blocks
    .flatMap((block) => {
      if (block.kind === 'list') return block.items.flat();
      return block.kind === 'paragraph' ? block.content : [];
    })
    .flatMap((part) => (part.kind === 'link' ? [part.href] : []));

describe('the guides (P8.1.2)', () => {
  it('have a file each, and no other', async () => {
    const files = await readdir(new URL('../../content/developers/', import.meta.url));
    expect(files.toSorted()).toEqual(GUIDES.map((slug) => `${slug}.md`).toSorted());
  });

  it('name the API and the admin of this environment', async () => {
    const texts = [...(await guides(API, ADMIN)).values()].map(plainText).join('\n');
    expect(texts).toContain('https://api.example.com/admin/v1/stores/');
    expect(texts).toContain('https://admin.example.com/apps/authorize');
    expect(texts).not.toMatch(/\{(?:API|ADMIN)_URL\}/);
  });

  it('link only to pages that exist', async () => {
    for (const [slug, article] of await guides(API, ADMIN)) {
      for (const href of linksOf(article)) {
        const name = href.replace('reference/', '');
        expect(
          isGuide(href) || isApiName(name) || href.startsWith('https://'),
          `${slug} → ${href}`,
        ).toBe(true);
      }
    }
  });

  it('explain every error that a program can get', async () => {
    const errors = plainText((await guides(API, ADMIN)).get('errors')!);
    // Those of signing in, which a program never does.
    const forPeople = ['mfa_required', 'mfa_enrollment_required', 'reauthentication_required'];
    expect(ERROR_CODES.filter((code) => !errors.includes(code))).toEqual(forPeople);
  });
});

describe('the reference', { timeout: 30_000 }, () => {
  it('has what an API token can call, and nothing for people only', () => {
    const { document, operations } = referenceOf('admin');
    expect(operations.size).toBeGreaterThan(100);
    for (const { id, permission } of operations.values()) {
      expect(API_TOKEN_PERMISSIONS, id).toContain(permission);
    }
    expect(operations.has('createApiToken')).toBe(false);
    expect(JSON.stringify(document)).not.toContain('__Host-');
    expect(referenceOf('admin').document).toBe(document);
  });

  it('tells what an operation takes and answers', () => {
    const operation = referenceOf('admin').operations.get('updateProduct');
    expect(operation).toMatchObject({
      method: 'PATCH',
      path: '/admin/v1/stores/{storeId}/products/{productId}',
      permission: 'products:write',
      deprecated: null,
      answer: { status: '200' },
    });
    expect(operation?.parameters.map(({ name, place }) => [name, place])).toEqual([
      ['storeId', 'path'],
      ['productId', 'path'],
      ['If-Match', 'header'],
    ]);
    const status = operation?.body?.fields.find(({ name }) => name === 'status');
    expect(status).toMatchObject({ type: '"draft" | "active" | "archived"', required: false });
    const variants = operation?.answer.shape?.fields.find(({ name }) => name === 'variants');
    expect(variants?.type).toBe('object[]');
    expect(variants?.fields.find(({ name }) => name === 'price')?.fields).not.toEqual([]);
  });

  it('has no field without a type, and an end to what holds itself', () => {
    const unnamed = (fields: readonly Field[]): string[] =>
      fields.flatMap(({ fields: inner, name, type }) => [
        ...(type === '' ? [name] : []),
        ...unnamed(inner),
      ]);
    for (const name of API_NAMES) {
      for (const { answer, body, id, parameters } of referenceOf(name).operations.values()) {
        const fields = [...parameters, ...(body?.fields ?? []), ...(answer.shape?.fields ?? [])];
        expect(unnamed(fields), id).toEqual([]);
      }
    }
  });

  it('keeps the operations of one thing together', () => {
    const tags = byTag(referenceOf('storefront'));
    expect([...tags.values()].flat()).toHaveLength(referenceOf('storefront').operations.size);
    expect(tags.size).toBeGreaterThan(1);
  });
});
