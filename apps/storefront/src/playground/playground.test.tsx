// The theme playground under React's server renderer, with the reference theme and the SDK's
// sample store. Outside Next.js, React's request cache keeps nothing, so the render context the
// playground assigns is held here instead.
import type { RenderContext } from '@sb/theme-sdk/runtime';
import { presetSlug, type TemplateKey } from '@sb/theme-sdk/document';
import type { ReactNode } from 'react';
import { renderToReadableStream } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import type * as RequestModule from '../render/request.ts';

import { loadPlayground, PlaygroundSections, PlaygroundTemplate } from './playground.tsx';

vi.mock('../render/request.ts', async (importActual) => {
  const actual = await importActual<typeof RequestModule>();
  // The factory runs before this file's imports, so it imports what it needs itself.
  const { configureRenderContext } = await import('@sb/theme-sdk/runtime');
  let held: RenderContext | null = null;
  configureRenderContext(() => {
    if (held === null) throw new Error('No render context assigned');
    return held;
  });
  return {
    ...actual,
    assignRenderContext: (value: RenderContext) => {
      held = value;
    },
  };
});

async function html(node: ReactNode): Promise<{ html: string; errors: unknown[] }> {
  const errors: unknown[] = [];
  const stream = await renderToReadableStream(node, {
    onError: (error) => void errors.push(error),
    // Every section in its own place, however much markup there is.
    progressiveChunkSize: Number.POSITIVE_INFINITY,
  });
  await stream.allReady;
  return { html: await new Response(stream).text(), errors };
}

/** The markup of one preset in the sections view, up to the next. */
function preset(page: string, id: string): string {
  const start = page.indexOf(`data-playground="${id}"`);
  if (start === -1) return '';
  const next = page.indexOf('data-playground="', start + 1);
  return page.slice(start, next === -1 ? undefined : next);
}

async function playground(locale = 'en', style = 'default') {
  const loaded = await loadPlayground('base', locale, style);
  if (loaded === null) throw new Error(`No playground for ${locale} ${style}`);
  return loaded;
}

describe('presetSlug', () => {
  it('names a style preset by the last word of its name', () => {
    expect(presetSlug('stylePresets.midnight')).toBe('midnight');
    expect(presetSlug('Warm Sand')).toBe('warm-sand');
  });
});

describe('loadPlayground', () => {
  it('loads a shipped theme in a language it has, or a pseudo-locale', async () => {
    const english = await playground();
    expect(english.theme.name).toBe('base');
    expect(english.locale).toBe('en');
    expect(Object.keys(english.templates)).toContain('product');
    expect((await playground('ar-XB')).locale).toBe('ar-XB');
    expect((await playground('en-XA')).locale).toBe('en-XA');
  });

  it('applies the style preset to the global settings', async () => {
    const classic = await playground('en', 'default');
    const midnight = await playground('en', 'midnight');
    expect(classic.settings.colorBackground).toBe('#ffffff');
    expect(midnight.settings.colorBackground).toBe('#0f172a');
  });

  it('knows no other theme, language or preset', async () => {
    expect(await loadPlayground('unknown', 'en', 'default')).toBeNull();
    expect(await loadPlayground('constructor', 'en', 'default')).toBeNull();
    expect(await loadPlayground('base', 'de', 'default')).toBeNull();
    expect(await loadPlayground('base', 'xx-nope', 'default')).toBeNull();
    expect(await loadPlayground('base', 'en', 'no-such-preset')).toBeNull();
  });
});

describe('PlaygroundSections', () => {
  it('renders every section a template may hold, each preset labelled, between the groups', async () => {
    const loaded = await playground();
    const { html: page, errors } = await html(
      <PlaygroundSections playground={loaded} empty={false} />,
    );

    expect(errors).toEqual([]);
    expect(page).not.toContain('data-sb-section-error');
    const shown = [...page.matchAll(/data-playground="([^"]+)"/g)].map(([, id]) => id);
    const expected = Object.entries(loaded.theme.manifest.sections)
      .filter(([, section]) => section.templates?.some((t) => !t.startsWith('group.')) ?? true)
      .flatMap(([type, section]) => section.presets.map((_, index) => `${type}/${String(index)}`));
    expect(shown).toEqual(expected);
    expect(shown).not.toContain('header/0');
    // The groups surround them once each.
    expect(page.match(/data-sb-section-type="header"/g)).toHaveLength(1);
    expect(page.match(/data-sb-section-type="footer"/g)).toHaveLength(1);
    // Labels in the theme's text, and sample data in the sections.
    expect(page).toContain('Image banner · Image banner');
    // A preset's own text too, never its key.
    expect(page).not.toMatch(/placeholders\.[a-z]/i);
    expect(preset(page, 'hero/0')).toContain('<img');
    // Sections with loaders stream in after the rest, at the end of the page.
    expect(page).toContain('Paper lantern');
  });

  it('renders the same sections without data, and pseudo-localized', async () => {
    const { html: page, errors } = await html(
      <PlaygroundSections playground={await playground('ar-XB')} empty />,
    );

    expect(errors).toEqual([]);
    expect(page).not.toContain('data-sb-section-error');
    // Settings left empty: the hero has no image. (Sections that read the route, such as a
    // collection's products, still show the sample store.)
    expect(preset(page, 'hero/0')).not.toContain('<img');
    // The theme's text is pseudo-localized, labels included.
    expect(page).toMatch(/data-playground="hero\/0"/);
    expect(page).not.toContain('Image banner');
  });
});

describe('PlaygroundTemplate', () => {
  it.each<TemplateKey>(['index', 'product', 'collection', 'search', 'page', '404'])(
    'renders the %s template with sample data between the groups',
    async (key) => {
      const { html: page, errors } = await html(
        <PlaygroundTemplate playground={await playground()} templateKey={key} empty={false} />,
      );

      expect(errors).toEqual([]);
      expect(page).not.toContain('data-sb-section-error');
      expect(page).toContain('<main id="main-content">');
      expect(page.match(/data-sb-section-type="header"/g)).toHaveLength(1);
    },
  );

  it('shows the product with its variants on the product template', async () => {
    const { html: page } = await html(
      <PlaygroundTemplate playground={await playground()} templateKey="product" empty={false} />,
    );

    expect(page).toMatch(/<h1[^>]*>Paper lantern<\/h1>/);
    expect(page).toContain('action="/cart/add"');
  });

  it('renders a template that the package does not ship as nothing', async () => {
    const { html: page } = await html(
      <PlaygroundTemplate playground={await playground()} templateKey="page.none" empty />,
    );

    expect(page).toContain('<main id="main-content"></main>');
  });
});
