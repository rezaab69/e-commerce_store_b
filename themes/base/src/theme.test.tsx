import { checkThemePackage } from '@sb/theme-sdk/document';
import {
  catalogKeys,
  configureRenderContext,
  SAMPLE,
  sampleDocument,
  sampleReferences,
  sampleRoute,
} from '@sb/theme-sdk/runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import en from '../locales/en.json' with { type: 'json' };
import { BASE_THEME } from '../package.ts';
import { configureEnglish, renderSection, route } from '../test/support.ts';
import { COLOR_SCHEMES } from './settings.ts';
import { theme } from './theme.tsx';

beforeAll(() => {
  configureEnglish();
});
afterAll(() => {
  configureRenderContext(null);
});

const { manifest } = theme;
const references = sampleReferences();

/** Every translation key the manifest names for the editor: names, labels and option labels. */
function editorKeys(): string[] {
  const keys: string[] = [];
  const settingsOf = (schema: (typeof manifest)['settings']) => {
    for (const descriptor of Object.values(schema)) {
      keys.push(descriptor.label);
      if (descriptor.group !== undefined) keys.push(`groups.${descriptor.group}`);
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

describe('the base theme', () => {
  it('ships its current manifest and a valid default for every template', () => {
    expect(BASE_THEME.manifest).toEqual(manifest);
    expect(checkThemePackage(BASE_THEME)).toEqual({ ok: true, value: undefined });
  });

  it('keeps every setting and section of 1.0.0 (storefront §13: additive within a major)', () => {
    expect(Object.keys(manifest.settings)).toEqual(
      expect.arrayContaining(['colorBackground', 'colorText', 'colorAccent', 'pageWidth']),
    );
    expect(Object.keys(manifest.sections.header?.settings ?? {})).toEqual(
      expect.arrayContaining(['logo', 'logoWidth', 'sticky']),
    );
    expect(Object.keys(manifest.sections.footer?.settings ?? {})).toContain('text');
    expect(Object.keys(manifest.sections['rich-text']?.settings ?? {})).toEqual(
      expect.arrayContaining(['heading', 'body', 'alignment']),
    );
  });

  it('names everything the editor shows with a key of its English catalog', () => {
    const known = new Set(catalogKeys(en));
    // Numbers, such as a choice of columns, read the same in every language.
    expect(editorKeys().filter((key) => !known.has(key) && !/^\d+$/.test(key))).toEqual([]);
  });

  it('has two style presets and a stylesheet in logical properties only', () => {
    expect(manifest.stylePresets.map(({ name }) => name)).toEqual([
      'stylePresets.classic',
      'stylePresets.midnight',
    ]);
    expect(theme.styles).toContain('[data-scheme=');
    // NFR-I18N-02: no physical direction in the theme's CSS.
    expect(theme.styles).not.toMatch(
      /(?:margin|padding|border)-(?:left|right)|(?<![-\w])(?:left|right)\s*:|text-align:\s*(?:left|right)|float:/,
    );
  });
});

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

function luminance(color: Rgb): number {
  const [r, g, b] = color.map((channel) => {
    const c = channel / 255;
    return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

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
        });
        expect(withData).not.toBe('');
        await expect(
          renderSection(empty.sections[type] as never, { at: route(), withData: false }),
        ).resolves.toBeTypeOf('string');
      });
    });
  }
});

describe('what the sections show', () => {
  it('header: the store’s name is the home page’s h1, a link elsewhere; the menu or defaults', async () => {
    const home = await renderSection({ type: 'header', settings: { menu: SAMPLE.ids.menu } });
    expect(home).toContain('<h1 class="header__brand"><a href="/" class="header__home">Lamp Works');
    expect(home).toContain('Skip to content');
    expect(home).toContain('<summary class="header__link">Lighting</summary>');
    expect(home).toContain('aria-label="Cart"');
    // Without a choice, the store's `main-menu`; without that either, home and the catalog.
    const product = await renderSection(
      { type: 'header', settings: { showSearch: false } },
      { at: route({ templateKey: 'product' }) },
    );
    expect(product).toContain('<div class="header__brand">');
    expect(product).toContain('<summary class="header__link">Lighting</summary>');
    expect(product).not.toContain('aria-label="Search"');
    const bare = await renderSection({ type: 'header' }, { withData: false });
    expect(bare).toContain('>Catalog</a>');
  });

  it('footer: the menu chosen, or the store’s `footer`', async () => {
    const footer = await renderSection({ type: 'footer' });
    expect(footer).toContain('>Refund policy</a>');
    expect(await renderSection({ type: 'footer' }, { withData: false })).not.toContain(
      'footer__menu',
    );
  });

  it('header: a logo without alt text is named after the store', async () => {
    const markup = await renderSection(
      { type: 'header', settings: { logo: { mediaId: SAMPLE.images.mug.id, alt: '' } } },
      { images: references.images },
    );
    expect(markup).toContain('alt="Lamp Works"');
    expect(markup).toContain('fetchPriority="high"');
  });

  it('product: title, price, picker, quantity and a buy form for the cart', async () => {
    const markup = await renderSection(
      sampleDocument(manifest, 'product-main', 0, { fill: true }).sections['product-main'] as never,
      { at: sampleRoute('product') },
    );
    expect(markup).toContain('<h1>Paper lantern</h1>');
    expect(markup).toContain('Lamp Works');
    // The first available variant, S / Red, on sale.
    expect(markup).toContain('$24.00');
    expect(markup).toContain('<s>$32.00</s>');
    expect(markup).toContain('<legend class="field__label">Size</legend>');
    expect(markup).toMatch(/<form[^>]*id="product-form-s"[^>]*action="\/cart\/add"/);
    expect(markup).toContain('<noscript>');
    expect(markup).toContain('Add to cart');
    expect(markup).toContain('Show image 2 of 5');
    expect(markup).toContain('form="product-form-s"');
  });

  it('product: stacked images, a dropdown, and no picker for a product without options', async () => {
    const stacked = await renderSection(
      {
        type: 'product-main',
        settings: { galleryLayout: 'stacked', showVendor: false },
        blocks: {
          v: { type: 'variant-picker', settings: { style: 'dropdown' } },
          t: { type: 'text', settings: { body: '<p>Care: dust gently.</p>' } },
        },
        blockOrder: ['v', 't'],
      },
      { at: sampleRoute('product') },
    );
    expect(stacked).toContain('gallery--stacked');
    expect(stacked).toContain('<select class="select"');
    expect(stacked).toContain('Blue (sold out)');
    expect(stacked).toContain('Care: dust gently.');
    const simple = await renderSection(
      {
        type: 'product-main',
        blocks: { v: { type: 'variant-picker' } },
        blockOrder: ['v'],
      },
      {
        at: route({
          templateKey: 'product',
          resource: { type: 'product', id: SAMPLE.ids.lamp, handle: 'oak-desk-lamp' },
        }),
      },
    );
    expect(simple).not.toContain('picker');
  });

  it('collections and products: cards with sale, sold-out and “from” prices', async () => {
    const featured = await renderSection(
      { type: 'featured-collection', settings: { collection: SAMPLE.ids.lighting } },
      { images: references.images },
    );
    expect(featured).toContain('<h2>Lighting</h2>');
    expect(featured).toContain('From $24.00');
    expect(featured).toContain('Sold out');
    expect(featured).toContain('href="/collections/lighting"');
    const grid = await renderSection(
      { type: 'collection-products' },
      { at: sampleRoute('collection') },
    );
    expect(grid).toContain('href="/products/ceramic-mug"');
    const missing = await renderSection(
      { type: 'collection-products' },
      { at: route({ templateKey: 'collection' }) },
    );
    expect(missing).toContain('There are no products in this collection yet.');
  });

  it('templates: search keeps the query, 404 offers search and home, pages show their text', async () => {
    expect(await renderSection({ type: 'main-search' }, { at: sampleRoute('search') })).toContain(
      'value="lantern"',
    );
    const notFound = await renderSection({ type: 'not-found' });
    expect(notFound).toContain('<h1>Page not found</h1>');
    expect(notFound).toContain('role="search"');
    expect(await renderSection({ type: 'main-page' }, { at: sampleRoute('page') })).toContain(
      'We have made lamps',
    );
    expect(await renderSection({ type: 'main-page' }, { at: sampleRoute('policy') })).toBe('');
    expect(await renderSection({ type: 'collection-grid' })).toContain('<h1>Collections</h1>');
  });
});
