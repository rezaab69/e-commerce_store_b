import { describe, expect, it } from 'vitest';

import { IDS } from '../../test/corpus.ts';
import { theme } from '../../test/fixture-theme/theme.tsx';
import type { StorefrontImage } from '../data/types.ts';
import {
  linkKey,
  referencesOf,
  type References,
  resolveTemplate,
  resolveThemeSettings,
} from './resolve.ts';
import type { TemplateDocument } from './template.ts';

const { manifest } = theme;

const IMAGE: StorefrontImage = {
  id: IDS.media,
  url: 'https://img.example/lantern.jpg',
  width: 1600,
  height: 900,
  alt: 'A paper lantern',
  focalPoint: null,
  sizes: [{ width: 1600, url: 'https://img.example/lantern.jpg' }],
  placeholder: null,
};

const REFERENCES: References = {
  images: new Map([[IDS.media, IMAGE]]),
  links: new Map([[`collection:${IDS.collection}`, '/collections/lanterns']]),
};

const home: TemplateDocument = {
  schemaVersion: 1,
  sections: {
    hero: {
      type: 'hero',
      settings: {
        image: { mediaId: IDS.media, alt: 'Lanterns at dusk', focalPoint: { x: 0.2, y: 0.8 } },
        height: 85,
        // Invalid since a theme update, say: falls back to the default.
        alignment: 'left',
      },
      blocks: {
        title: { type: 'heading', settings: { text: 'Light up' } },
        shop: { type: 'button', settings: { link: { type: 'collection', id: IDS.collection } } },
        gone: { type: 'button', settings: { link: { type: 'product', id: IDS.product } } },
        url: { type: 'button', settings: { link: { type: 'url', url: 'https://example.com' } } },
        home: { type: 'button', settings: { link: { type: 'home' } } },
        hidden: { type: 'text', disabled: true },
        map: { type: 'map' },
        orphan: { type: 'heading' },
      },
      blockOrder: ['title', 'shop', 'gone', 'url', 'home', 'hidden', 'map', 'title', 'missing'],
    },
    old: { type: 'slideshow' },
    off: { type: 'featured-collection', disabled: true },
    notes: { type: 'rich-text', blocks: { b: { type: 'button' } }, blockOrder: ['b'] },
    featured: { type: 'featured-collection', settings: { collection: IDS.collection } },
    unordered: { type: 'hero' },
  },
  order: ['hero', 'old', 'off', 'ghost', 'notes', 'featured', 'hero'],
};

describe('the style of an element (ADR-031)', () => {
  const styled: TemplateDocument = {
    schemaVersion: 1,
    sections: {
      hero: {
        type: 'hero',
        style: {
          base: { gap: '4px', color: 'theme:gone', backgroundImage: { mediaId: IDS.media } },
        },
        blocks: { title: { type: 'heading', style: { base: { gap: 'wide' } } } },
        blockOrder: ['title'],
      },
      featured: { type: 'featured-collection' },
    },
    order: ['hero', 'featured'],
  };

  it('comes with the images it names, without what is not valid', () => {
    const { sections } = resolveTemplate(styled, manifest, REFERENCES);
    expect(sections[0]?.style).toEqual({
      rules: { base: { gap: '4px', backgroundImage: { mediaId: IDS.media } } },
      images: [IMAGE],
    });
    expect(sections[0]?.blocks[0]).not.toHaveProperty('style');
    expect(sections[1]).not.toHaveProperty('style');
  });

  it('names its images for the page to look up', () => {
    expect(referencesOf(manifest, { templates: [styled] }).mediaIds).toEqual([IDS.media]);
  });
});

describe('resolveTemplate', () => {
  const resolved = resolveTemplate(home, manifest, REFERENCES);

  it('renders sections in order, without hidden, unknown, unordered or repeated ones', () => {
    expect(resolved.sections.map(({ id }) => id)).toEqual(['hero', 'notes', 'featured']);
  });

  it('applies defaults to every setting the document does not store, or stores invalidly', () => {
    expect(resolved.sections[2]?.settings).toEqual({
      heading: 'Featured products',
      collection: IDS.collection,
      count: 4,
      columns: '4',
    });
    expect(resolved.sections[0]?.settings).toMatchObject({
      height: 85,
      alignment: 'center',
      overlay: false,
      overlayOpacity: 0.3,
      scheme: 'scheme-1',
      video: null,
    });
    const notes = resolved.sections[1]?.settings;
    expect(notes).toMatchObject({ width: 'md', accent: null, collections: [], rating: null });
  });

  it('resolves images with the document’s alt text and focal point, and links to addresses', () => {
    expect(resolved.sections[0]?.settings.image).toEqual({
      ...IMAGE,
      alt: 'Lanterns at dusk',
      focalPoint: { x: 0.2, y: 0.8 },
    });
    const links = resolved.sections[0]?.blocks.map(({ id, settings }) => [
      id,
      settings.link ?? null,
    ]);
    expect(links).toEqual([
      ['title', null],
      ['shop', { href: '/collections/lanterns' }],
      // A resource that no longer exists: the block renders without its link.
      ['gone', null],
      ['url', { href: 'https://example.com' }],
      ['home', { href: '/' }],
    ]);
  });

  it('keeps the blocks in their order, and reports those it left out', () => {
    expect(resolved.sections[0]?.blocks[0]).toEqual({
      id: 'title',
      type: 'heading',
      settings: { text: 'Light up', size: 'medium' },
    });
    expect(resolved.skipped).toEqual([
      { id: 'map', type: 'map', reason: 'unknown_type' },
      { id: 'old', type: 'slideshow', reason: 'unknown_type' },
      { id: 'b', type: 'button', reason: 'not_accepted' },
    ]);
  });

  it('gives null for an image the runtime did not find, and resolves without references', () => {
    const bare = resolveTemplate(home, manifest);
    expect(bare.sections[0]?.settings.image).toBeNull();
    const plain = { ...IMAGE };
    const withoutOverrides = resolveTemplate(
      {
        schemaVersion: 1,
        sections: { h: { type: 'hero', settings: { image: { mediaId: IDS.media } } } },
        order: ['h'],
      },
      manifest,
      REFERENCES,
    );
    expect(withoutOverrides.sections[0]?.settings.image).toEqual(plain);
  });
});

describe('resolveThemeSettings', () => {
  it('applies the theme’s defaults, and resolves its images', () => {
    expect(
      resolveThemeSettings(
        { accent: '#000000', logo: { mediaId: IDS.media } },
        manifest,
        REFERENCES,
      ),
    ).toEqual({
      accent: '#000000',
      scheme: 'scheme-1',
      bodyFont: 'inter',
      pageWidth: 80,
      logo: IMAGE,
    });
    expect(resolveThemeSettings(undefined, manifest).logo).toBeNull();
  });
});

describe('referencesOf', () => {
  it('lists each image and resource link of the templates and theme settings once', () => {
    const header: TemplateDocument = {
      schemaVersion: 1,
      sections: {
        header: { type: 'header', settings: { logo: { mediaId: IDS.media } } },
        old: { type: 'slideshow' },
      },
      order: ['header'],
    };
    const request = referencesOf(manifest, {
      templates: [home, header],
      settings: { logo: { mediaId: `med_01h455vb4pex5vsknk084sn02r` } },
    });
    expect(request).toEqual({
      mediaIds: [`med_01h455vb4pex5vsknk084sn02r`, IDS.media],
      links: [
        { type: 'collection', id: IDS.collection },
        { type: 'product', id: IDS.product },
      ],
    });
    expect(referencesOf(manifest, {})).toEqual({ mediaIds: [], links: [] });
  });

  it('keys resource links by type and identifier', () => {
    expect(linkKey({ type: 'page', id: IDS.page })).toBe(`page:${IDS.page}`);
  });
});
