import { describe, expect, it } from 'vitest';

import { buttonBlock, hero, richText, theme } from '../../test/fixture-theme/theme.tsx';
import { defineBlock, defineSection, defineTheme, ThemeDefinitionError } from '../define.ts';
import type { AnySectionDefinition, ThemeInput } from '../definitions.ts';
import { s, type SettingsSchema } from '../settings.ts';
import { buildManifest, serializeManifest } from './manifest.ts';

const plainSection = defineSection({ type: 'plain', name: 'Plain', Component: () => null });

function problemsOf(input: Partial<ThemeInput<SettingsSchema>>): readonly string[] {
  const result = buildManifest({
    name: 'test',
    version: '1.0.0',
    sections: [plainSection],
    ...input,
  });
  return result.ok ? [] : result.error;
}

describe('the manifest of a theme', () => {
  const { manifest } = theme;

  it('describes the theme, its global settings, presets and schemes', () => {
    expect(manifest).toMatchObject({
      manifestVersion: 1,
      name: 'fixture',
      version: '2.1.0',
      major: 2,
      colorSchemes: ['scheme-1', 'scheme-2'],
      stylePresets: [{ name: 'Night', settings: { accent: '#f59e0b', scheme: 'scheme-2' } }],
      migrations: [2],
    });
    expect(manifest.settings.pageWidth).toEqual({
      kind: 'range',
      label: 'Page width',
      group: 'layout',
      min: 60,
      max: 120,
      step: 10,
      unit: 'rem',
      default: 80,
    });
  });

  it('describes each section: settings, accepted blocks, limits, places and presets', () => {
    expect(Object.keys(manifest.sections)).toEqual([
      'header',
      'hero',
      'featured-collection',
      'product-main',
      'rich-text',
    ]);
    expect(manifest.sections.hero).toMatchObject({
      name: 'sections.hero.name',
      blocks: ['heading', 'button', 'text'],
      maxBlocks: 4,
      maxPerTemplate: null,
      templates: null,
      loader: false,
      presets: [
        {
          name: 'Hero',
          settings: { height: 70 },
          blocks: [
            { type: 'heading', settings: { text: 'Welcome' } },
            { type: 'button', settings: {} },
          ],
        },
      ],
    });
    expect(manifest.sections.header?.templates).toEqual(['group.header']);
    expect(manifest.sections['featured-collection']?.loader).toBe(true);
    expect(manifest.sections.hero?.settings.overlayOpacity?.visibleIf).toEqual({
      setting: 'overlay',
      equals: true,
    });
  });

  it('describes each block once, shared by the sections that accept it', () => {
    expect(Object.keys(manifest.blocks)).toEqual(['heading', 'button', 'text']);
    expect(manifest.blocks.button).toMatchObject({ name: 'blocks.button.name', limit: 2 });
    expect(manifest.blocks.heading?.limit).toBeNull();
    expect(manifest.blocks.button?.settings.style).toMatchObject({
      kind: 'select',
      options: [
        { value: 'primary', label: 'Primary' },
        { value: 'secondary', label: 'Secondary' },
      ],
      default: 'primary',
    });
  });

  it('is plain data: its JSON is stable and reads back to the same manifest', () => {
    const json = serializeManifest(manifest);
    expect(json.endsWith('}\n')).toBe(true);
    expect(JSON.parse(json)).toEqual(manifest);
    expect(serializeManifest(JSON.parse(json) as typeof manifest)).toBe(json);
  });

  it('keeps the definitions the runtime renders, by type', () => {
    expect(theme.sections.hero).toBe(hero);
    expect(theme.kind).toBe('theme');
    expect(Object.keys(theme.migrations)).toEqual(['2']);
  });
});

describe('checking theme definitions', () => {
  it('accepts a minimal theme', () => {
    expect(problemsOf({})).toEqual([]);
    expect(
      defineTheme({ name: 'test', version: '1.0.0', sections: [plainSection] }).manifest,
    ).toMatchObject({
      settings: {},
      stylePresets: [],
      colorSchemes: null,
      migrations: [],
    });
  });

  it('checks the name, the version and that there are sections', () => {
    expect(problemsOf({ name: 'My Theme', version: '1.0', sections: [] })).toEqual([
      'name: lowercase words joined by hyphens',
      'version: a semantic version such as 1.0.0',
      'sections: a theme has at least one section',
    ]);
    expect(problemsOf({ version: '3.0.0-beta.1' })).toEqual([]);
  });

  it('checks color schemes', () => {
    expect(problemsOf({ colorSchemes: [] })).toEqual([
      'colorSchemes: at least one scheme when declared',
    ]);
    expect(problemsOf({ colorSchemes: ['dark', 'dark', 'Light'] })).toEqual([
      'colorSchemes: unique schemes',
      'colorSchemes: Light is not lowercase words joined by hyphens',
    ]);
  });

  it('checks every setting declaration and default', () => {
    const settings = {
      Heading: s.text({ label: 'H' }),
      short: s.text({ label: 'S', maxLength: 0 }),
      range: s.range({ label: 'R', min: 5, max: 1, step: 0, default: 3 }),
      count: s.number({ label: 'N', min: 3, max: 1, step: -1 }),
      outOf: s.range({ label: 'O', min: 0, max: 10, default: 11 }),
      empty: s.select({ label: 'E', options: ['a', 'a'] }),
      list: s.productList({ label: 'L', max: 0 }),
      shown: s.text({ label: 'V', visibleIf: { setting: 'missing', equals: true } }),
      self: s.checkbox({ label: 'X', visibleIf: { setting: 'self', equals: true } }),
      scheme: s.colorScheme({ label: 'C', default: 'night' }),
      ink: s.color({ label: 'I', contrastWith: ['ink', 'paper', 'shown', 'missing'] }),
      paper: s.color({ label: 'P', default: '#ffffff', contrastWith: ['ink'] }),
    };
    expect(problemsOf({ settings, colorSchemes: ['day'] })).toEqual([
      'settings.Heading: a setting key is a camelCase word',
      'settings.short: the maximum length is a positive whole number',
      'settings.range: the minimum is below the maximum',
      'settings.range: the step is positive',
      'settings.range: the default is invalid (too_small)',
      'settings.count: the minimum is not above the maximum',
      'settings.count: the step is positive',
      'settings.outOf: the default is invalid (too_big)',
      'settings.empty: option values are unique',
      'settings.list: the maximum count is a positive whole number',
      'settings.shown: visibleIf names no other setting of the schema (missing)',
      'settings.self: visibleIf names no other setting of the schema (self)',
      'settings.scheme: the default is invalid (not_an_option)',
      'settings.ink: contrastWith names no other color of the schema (ink)',
      'settings.ink: contrastWith names no other color of the schema (shown)',
      'settings.ink: contrastWith names no other color of the schema (missing)',
    ]);
    const noOptions = { ...s.select({ label: 'S', options: ['a'] }), options: [] };
    expect(problemsOf({ settings: { choice: noOptions } })).toEqual([
      'settings.choice: a choice has at least one option',
      'settings.choice: the default is invalid (not_an_option)',
    ]);
  });

  it('checks style presets against the global settings', () => {
    expect(
      problemsOf({
        settings: { accent: s.color({ label: 'A' }) },
        stylePresets: [{ name: 'Dark', settings: { accent: 'black', missing: 1 } }],
      }),
    ).toEqual([
      'stylePresets[0].settings.accent: invalid value (invalid_format)',
      'stylePresets[0].settings: no setting missing',
    ]);
  });

  it('checks sections: types, limits, places, presets and blocks', () => {
    const imposter = defineBlock({ type: 'button', name: 'Another button' });
    const bad = defineSection({
      type: 'Bad Section',
      name: 'Bad',
      maxBlocks: 60,
      maxPerTemplate: 0,
      templates: ['home', 'group.sidebar'],
      blocks: [imposter, defineBlock({ type: 'Odd', name: 'Odd', limit: 1.5 })],
      Component: () => null,
    });
    const presets = {
      ...defineSection({
        type: 'presets',
        name: 'Presets',
        maxBlocks: 1,
        blocks: [buttonBlock],
        settings: { size: s.range({ label: 'S', min: 1, max: 3, default: 2 }) },
        Component: () => null,
      }),
      presets: [
        {
          name: 'Too much',
          settings: { size: 9, color: 'red' },
          blocks: [{ type: 'button', settings: { label: 3 } }, { type: 'heading' }],
        },
      ],
    } as unknown as AnySectionDefinition;
    expect(problemsOf({ sections: [hero, bad, presets, richText, hero] })).toEqual([
      'blocks.button: two blocks share this type',
      'blocks.Odd: a type is lowercase words joined by hyphens',
      'blocks.Odd: the limit is a positive whole number',
      'sections.Bad Section: a type is lowercase words joined by hyphens',
      'sections.Bad Section: maxPerTemplate is a positive whole number',
      "sections.Bad Section: maxBlocks is above the platform's 50",
      'sections.Bad Section: no template type or section group home',
      'sections.Bad Section: no template type or section group group.sidebar',
      'sections.presets.presets[0].settings.size: invalid value (too_big)',
      'sections.presets.presets[0].settings: no setting color',
      'sections.presets.presets[0].blocks[0].settings.label: invalid value (invalid_type)',
      'sections.presets.presets[0].blocks[1]: the section accepts no block heading',
      'sections.presets.presets[0]: more blocks than the section allows',
      'sections.hero: two sections share this type',
    ]);
  });

  it('checks that migrations convert to majors the theme has', () => {
    expect(
      problemsOf({
        version: '2.0.0',
        migrations: { 2: (data) => data, 3: (data) => data, 1: (data) => data },
      }),
    ).toEqual([
      'migrations: 1 is not a major version from 2 to 2',
      'migrations: 3 is not a major version from 2 to 2',
    ]);
  });

  it('refuses an inconsistent theme when it is defined, listing every problem', () => {
    const define = () => defineTheme({ name: 'Bad', version: 'x', sections: [plainSection] });
    expect(define).toThrow(ThemeDefinitionError);
    expect(define).toThrow(
      'The theme definition is invalid:\n- name: lowercase words joined by hyphens\n- version: a semantic version such as 1.0.0',
    );
    try {
      define();
    } catch (error) {
      expect((error as ThemeDefinitionError).problems).toHaveLength(2);
    }
  });
});
