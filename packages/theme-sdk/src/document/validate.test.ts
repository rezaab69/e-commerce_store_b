import { describe, expect, it } from 'vitest';

import { INVALID, VALID } from '../../test/corpus.ts';
import { theme } from '../../test/fixture-theme/theme.tsx';
import { pointer, validateTemplate, validateThemeSettings } from './validate.ts';

const { manifest } = theme;

describe('validateTemplate: the corpus', () => {
  it.each(VALID.map((entry) => [entry.name, entry] as const))(
    'accepts %s',
    (_, { key, document }) => {
      const result = validateTemplate(document, manifest, { key });
      expect(result).toEqual({ ok: true, value: document });
    },
  );

  it.each(INVALID.map((entry) => [entry.name, entry] as const))(
    'rejects %s, with path-level issues',
    (_, { key, document, issues }) => {
      expect(validateTemplate(document, manifest, { key })).toEqual({ ok: false, error: issues });
    },
  );

  it('covers every issue code the validator reports', () => {
    const codes = new Set(INVALID.flatMap(({ issues }) => issues.map(({ code }) => code)));
    expect([...codes].sort()).toEqual(
      [
        'block_not_allowed',
        'duplicate',
        'duplicate_in_order',
        'host_not_allowed',
        'invalid_format',
        'invalid_shape',
        'invalid_template_key',
        'invalid_type',
        'missing_from_order',
        'not_an_option',
        'not_on_step',
        'section_not_allowed',
        'too_big',
        'too_long',
        'too_many',
        'too_many_blocks',
        'too_many_of_type',
        'too_many_sections',
        'unknown_block',
        'unknown_in_order',
        'unknown_key',
        'unknown_section',
        'unknown_setting',
        'unsupported_schema_version',
      ].sort(),
    );
  });
});

describe('validateTemplate: limits', () => {
  const sections = (count: number) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, n) => [`s${String(n)}`, { type: 'hero' }]),
    );
  const document = (count: number) => ({
    schemaVersion: 1,
    sections: sections(count),
    order: Object.keys(sections(count)),
  });

  it('takes the limits from configuration, so a plan can set lower ones', () => {
    const limits = { sectionsPerTemplate: 3, blocksPerSection: 1 };
    expect(validateTemplate(document(3), manifest, { key: 'index', limits }).ok).toBe(true);
    expect(validateTemplate(document(4), manifest, { key: 'index', limits })).toEqual({
      ok: false,
      error: [{ path: '/sections', code: 'too_many_sections', params: { maximum: 3 } }],
    });
    const twoBlocks = {
      schemaVersion: 1,
      sections: {
        a: {
          type: 'hero',
          blocks: { x: { type: 'heading' }, y: { type: 'text' } },
          blockOrder: ['x', 'y'],
        },
      },
      order: ['a'],
    };
    expect(validateTemplate(twoBlocks, manifest, { key: 'index', limits })).toEqual({
      ok: false,
      error: [{ path: '/sections/a/blocks', code: 'too_many_blocks', params: { maximum: 1 } }],
    });
  });
});

describe('validateThemeSettings', () => {
  it('accepts the theme settings a store may store', () => {
    expect(validateThemeSettings({ accent: '#000000', scheme: 'scheme-2' }, manifest).ok).toBe(
      true,
    );
    expect(validateThemeSettings({}, manifest).ok).toBe(true);
  });

  it('rejects unknown settings and invalid values with their paths', () => {
    expect(validateThemeSettings({ accent: 'black', width: 3, pageWidth: 65 }, manifest)).toEqual({
      ok: false,
      error: [
        { path: '/accent', code: 'invalid_format' },
        { path: '/width', code: 'unknown_setting' },
        { path: '/pageWidth', code: 'not_on_step', params: { step: 10 } },
      ],
    });
    expect(validateThemeSettings(null, manifest)).toEqual({
      ok: false,
      error: [{ path: '', code: 'invalid_shape' }],
    });
    expect(validateThemeSettings([], manifest).ok).toBe(false);
  });
});

describe('pointer', () => {
  it('escapes JSON Pointer segments (RFC 6901)', () => {
    expect(pointer()).toBe('');
    expect(pointer('sections', 'a/b', 'c~d', 0)).toBe('/sections/a~1b/c~0d/0');
  });
});
