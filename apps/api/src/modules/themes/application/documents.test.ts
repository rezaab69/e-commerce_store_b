import { BASE_THEME } from '@sb/theme-base/package';
import type { TemplateDocument } from '@sb/theme-sdk/document';
import { describe, expect, it } from 'vitest';

import { fieldIssuesOf, fieldPathOf, sanitizeSettings, sanitizeTemplate } from './documents.ts';

const { manifest } = BASE_THEME;
const sanitize = (html: string): string => `clean(${html})`;

describe('sanitizeSettings', () => {
  it('sanitizes rich text only, and keeps other values and unknown keys as they are', () => {
    const schema = manifest.sections['rich-text']?.settings ?? {};
    expect(
      sanitizeSettings(
        schema,
        { heading: '<b>x</b>', body: '<p>y</p>', alignment: 'center', other: '<i>z</i>', bad: 3 },
        sanitize,
      ),
    ).toEqual({
      heading: '<b>x</b>',
      body: 'clean(<p>y</p>)',
      alignment: 'center',
      other: '<i>z</i>',
      bad: 3,
    });
  });
});

describe('sanitizeTemplate', () => {
  it('sanitizes the rich text of every section it knows, and leaves the rest', () => {
    const document: TemplateDocument = {
      schemaVersion: 1,
      sections: {
        a: { type: 'rich-text', settings: { body: '<p>a</p>' } },
        b: { type: 'rich-text' },
        c: { type: 'unknown', settings: { body: '<p>c</p>' } },
        d: {
          type: 'rich-text',
          blocks: { x: { type: 'unknown', settings: { body: '<p>d</p>' } } },
        },
      },
      order: ['a', 'b', 'c', 'd'],
    };
    expect(sanitizeTemplate(document, manifest, sanitize)).toEqual({
      ...document,
      sections: {
        ...document.sections,
        a: { type: 'rich-text', settings: { body: 'clean(<p>a</p>)' } },
      },
    });
  });

  it('sanitizes the rich text of blocks', () => {
    const withBlocks = {
      ...manifest,
      blocks: {
        text: {
          name: 'Text',
          limit: null,
          settings: { body: { kind: 'richtext', label: 'Body', maxLength: 100 } },
        },
      },
    } as typeof manifest;
    const document: TemplateDocument = {
      schemaVersion: 1,
      sections: {
        a: {
          type: 'rich-text',
          blocks: { x: { type: 'text', settings: { body: '<p>x</p>' } }, y: { type: 'text' } },
          blockOrder: ['x', 'y'],
        },
      },
      order: ['a'],
    };
    expect(sanitizeTemplate(document, withBlocks, sanitize).sections.a?.blocks).toEqual({
      x: { type: 'text', settings: { body: 'clean(<p>x</p>)' } },
      y: { type: 'text' },
    });
  });
});

describe('field issues', () => {
  it('turn JSON Pointers into the paths of the request body', () => {
    expect(fieldPathOf('document', '')).toBe('document');
    expect(fieldPathOf('document', '/sections/hero/settings/height')).toBe(
      'document.sections.hero.settings.height',
    );
    expect(fieldPathOf('document', '/order/2')).toBe('document.order[2]');
    expect(fieldPathOf('settings', '/a~1b/c~0d')).toBe('settings.a/b.c~d');
  });

  it('carry the code, and a message with the limit when there is one', () => {
    expect(
      fieldIssuesOf('document', [
        { path: '/sections/a/type', code: 'unknown_section', params: { type: 'x' } },
        { path: '/order/0', code: 'unknown_in_order' },
      ]),
    ).toEqual([
      {
        path: 'document.sections.a.type',
        code: 'unknown_section',
        message: 'Is not a section of this theme. (type x)',
      },
      {
        path: 'document.order[0]',
        code: 'unknown_in_order',
        message: 'Names nothing in the document.',
      },
    ]);
  });
});
