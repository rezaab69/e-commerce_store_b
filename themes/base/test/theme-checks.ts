// What every first-party theme must pass (storefront §14; testing strategy §5.7; P5.8.3), called
// from each theme's own test: its package and its text are whole, its colors meet AA contrast in
// every style preset and color scheme, and every section renders with and without its data.
import { SUPPORTED_LOCALES } from '@sb/i18n';
import type { MessageTree, ThemeDefinition } from '@sb/theme-sdk';
import {
  checkThemePackage,
  contrastRatio,
  type ThemeManifest,
  type ThemePackage,
  translatePresets,
} from '@sb/theme-sdk/document';
import {
  catalogKeys,
  configureRenderContext,
  sampleDocument,
  sampleReferences,
  sampleRoute,
} from '@sb/theme-sdk/runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { COLOR_SCHEMES } from '../src/settings.ts';
import { configureEnglish, renderSection, route } from './support.ts';

export { configureEnglish, renderSection } from './support.ts';

/** Every translation key the manifest names for the editor: names, labels and option labels. */
function editorKeys(manifest: ThemeManifest): string[] {
  const keys: string[] = [];
  const settingsOf = (schema: ThemeManifest['settings']) => {
    for (const descriptor of Object.values(schema)) {
      keys.push(descriptor.label);
      if (descriptor.group !== undefined) keys.push(`groups.${descriptor.group}`);
      if (descriptor.info !== undefined) keys.push(descriptor.info);
      if ('options' in descriptor) keys.push(...descriptor.options.map(({ label }) => label));
    }
  };
  settingsOf(manifest.settings);
  keys.push(...manifest.stylePresets.map(({ name }) => name));
  keys.push(...(manifest.colorSchemes ?? []).map((scheme) => `colorSchemes.${scheme}`));
  for (const section of Object.values(manifest.sections)) {
    keys.push(section.name, ...section.presets.map(({ name }) => name));
    settingsOf(section.settings);
  }
  for (const block of Object.values(manifest.blocks)) {
    keys.push(block.name);
    settingsOf(block.settings);
  }
  return keys;
}

// WCAG 2.2: text 4.5:1 against its background; controls' boundaries 3:1 (1.4.11).
type Rgb = readonly [number, number, number];

function rgb(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1, 7), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** `color-mix(in srgb, a share, b)`, as the stylesheet mixes borders. */
function mix(a: Rgb, b: Rgb, share: number): Rgb {
  return [0, 1, 2].map((i) => Math.round((a[i] ?? 0) * share + (b[i] ?? 0) * (1 - share))) as never;
}

function hex(color: Rgb): string {
  return `#${color.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

const contrast = (a: Rgb, b: Rgb): number => contrastRatio(hex(a), hex(b)) ?? 0;

export interface ThemeUnderTest {
  readonly theme: ThemeDefinition;
  readonly package: ThemePackage;
  readonly messages: MessageTree;
}

export function describeTheme({ theme, package: shipped, messages }: ThemeUnderTest): void {
  const { manifest } = theme;
  const references = sampleReferences();

  beforeAll(() => {
    configureEnglish({}, messages);
  });
  afterAll(() => {
    configureRenderContext(null);
  });

  describe(`the ${theme.name} theme`, () => {
    it('ships its current manifest and a valid default for every template', () => {
      expect(shipped.slug).toBe(theme.name);
      expect(shipped.manifest).toEqual(manifest);
      expect(checkThemePackage(shipped)).toEqual({ ok: true, value: undefined });
    });

    it('speaks to shoppers in every language that its package says it does', () => {
      expect(theme.locales).toEqual(shipped.locales);
      expect(Object.keys(shipped.locales ?? {})).toEqual([...SUPPORTED_LOCALES]);
    });

    it('names everything the editor shows with a key of its English catalog', () => {
      const known = new Set(catalogKeys(messages));
      // Numbers, such as a choice of columns, read the same in every language.
      expect(editorKeys(manifest).filter((key) => !known.has(key) && !/^\d+$/.test(key))).toEqual(
        [],
      );
    });

    it('says what it is for, for the theme catalog', () => {
      expect(catalogKeys(messages)).toContain('theme.description');
    });

    it('writes the text of its presets with keys of its English catalog', () => {
      const known = new Set(catalogKeys(messages));
      const used: string[] = [];
      translatePresets(manifest, (key) => {
        used.push(key);
        return null;
      });
      expect(used).toContain('placeholders.heroHeading');
      expect(used.filter((key) => !known.has(key))).toEqual([]);
    });

    it('has every setting the platform reads, of the kind it reads (storefront §4)', () => {
      expect(
        Object.fromEntries(
          ['logo', 'favicon', 'socialImage', 'colorAccent', 'colorAccentText', 'customCss'].map(
            (key) => [key, manifest.settings[key]?.kind],
          ),
        ),
      ).toEqual({
        logo: 'image',
        favicon: 'image',
        socialImage: 'image',
        colorAccent: 'color',
        colorAccentText: 'color',
        customCss: 'css',
      });
    });

    it('has style presets, and a stylesheet in logical properties only', () => {
      expect(manifest.stylePresets.length).toBeGreaterThanOrEqual(3);
      expect(theme.styles).toContain('[data-scheme=');
      // NFR-I18N-02: no physical direction in the theme's CSS.
      expect(theme.styles).not.toMatch(
        /(?:margin|padding|border)-(?:left|right)|(?<![-\w])(?:left|right)\s*:|text-align:\s*(?:left|right)|float:/,
      );
    });
  });

  describe('style presets meet AA contrast in every color scheme (storefront §14)', () => {
    const defaults = Object.fromEntries(
      Object.entries(manifest.settings).map(([key, descriptor]) => [
        key,
        'default' in descriptor ? descriptor.default : undefined,
      ]),
    );
    for (const preset of manifest.stylePresets) {
      const colors = { ...defaults, ...preset.settings } as Record<string, string>;
      const [background, surface, text, accent, onAccent] = [
        'colorBackground',
        'colorSurface',
        'colorText',
        'colorAccent',
        'colorAccentText',
      ].map((key) => rgb(colors[key] ?? '#000000')) as [Rgb, Rgb, Rgb, Rgb, Rgb];
      // The roles of styles/base.ts: background, text, accent, text on accent.
      const schemes: Record<(typeof COLOR_SCHEMES)[number], [Rgb, Rgb, Rgb, Rgb]> = {
        default: [background, text, accent, onAccent],
        surface: [surface, text, accent, onAccent],
        inverse: [text, background, background, text],
        accent: [accent, onAccent, onAccent, accent],
      };
      for (const scheme of COLOR_SCHEMES) {
        it(`${preset.name}, ${scheme}`, () => {
          const [bg, fg, buttonBg, buttonFg] = schemes[scheme];
          expect(contrast(fg, bg), 'text').toBeGreaterThanOrEqual(4.5);
          expect(contrast(buttonFg, buttonBg), 'button text').toBeGreaterThanOrEqual(4.5);
          expect(contrast(buttonBg, bg), 'button against the page').toBeGreaterThanOrEqual(3);
          expect(contrast(mix(fg, bg, 0.55), bg), 'field borders').toBeGreaterThanOrEqual(3);
        });
      }
    }
  });

  describe('every section and preset (storefront §14 Resilience)', () => {
    for (const [type, section] of Object.entries(manifest.sections)) {
      const at = sampleRoute((section.templates?.[0] ?? 'index') as never);
      section.presets.forEach((preset, index) => {
        it(`${type}: ${preset.name} renders with sample data and with none`, async () => {
          const filled = sampleDocument(manifest, type, index, { fill: true });
          const empty = sampleDocument(manifest, type, index, { fill: false });
          const withData = await renderSection(filled.sections[type] as never, {
            at,
            images: references.images,
            theme,
          });
          expect(withData).not.toBe('');
          await expect(
            renderSection(empty.sections[type] as never, {
              at: route(),
              withData: false,
              theme,
            }),
          ).resolves.toBeTypeOf('string');
        });
      });
    }
  });

  describe('what the editor changes at once (storefront §12.3)', () => {
    const INSTANT = new Set(['text', 'textarea', 'richtext']);
    /** Each mark in the markup of a section, with the block it is in. */
    const marksOf = (markup: string) => {
      const page = new DOMParser().parseFromString(markup, 'text/html');
      const blockOf = (element: Element) =>
        element.closest('[data-sb-block-type]')?.getAttribute('data-sb-block-type') ?? null;
      return {
        contents: [...page.querySelectorAll('[data-sb-setting]')].map((element) => ({
          block: blockOf(element),
          setting: element.getAttribute('data-sb-setting') ?? '',
        })),
        attributes: [...page.querySelectorAll('[data-sb-setting-attributes]')].flatMap((element) =>
          (element.getAttribute('data-sb-setting-attributes') ?? '').split(' ').map((pair) => {
            const [attribute = '', setting = ''] = pair.split('=');
            return { attribute, setting, shown: element.getAttribute(attribute) };
          }),
        ),
      };
    };

    for (const [type, section] of Object.entries(manifest.sections)) {
      it(`${type}: marks settings it has, and none on a live page`, async () => {
        const at = sampleRoute((section.templates?.[0] ?? 'index') as never);
        const sample = sampleDocument(manifest, type, 0, { fill: true }).sections[type] as never;
        const render = () => renderSection(sample, { at, images: references.images, theme });
        expect(await render()).not.toMatch(/data-sb-setting/);
        configureEnglish({ mode: 'draft' }, messages);
        const { contents, attributes } = marksOf(await render());
        configureEnglish({}, messages);

        for (const { block, setting } of contents) {
          const schema = block === null ? section.settings : manifest.blocks[block]?.settings;
          expect(INSTANT, `${String(block)}.${setting}`).toContain(schema?.[setting]?.kind);
        }
        for (const { attribute, setting, shown } of attributes) {
          const descriptor = section.settings[setting];
          expect(['color_scheme', 'alignment', 'spacing']).toContain(descriptor?.kind);
          expect(shown, attribute).toBeTruthy();
        }
        // Every section with a color scheme changes it at once.
        const marked = attributes.map(({ setting }) => setting);
        expect(marked.includes('colorScheme')).toBe('colorScheme' in section.settings);
      });
    }
  });
}
