import { money } from '@sb/core';
import { createFormatters } from '@sb/i18n';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { theme } from '../../test/fixture-theme/theme.tsx';
import type { RichTextHtml, StorefrontImage } from '../data/types.ts';
import {
  configureRenderContext,
  currentStore,
  type RenderContext,
  renderContext,
} from './context.ts';
import { Block, blockAttributes, editable, editableAttributes, SectionFrame } from './editor.tsx';
import { Form } from './form.tsx';
import { Image } from './image.tsx';
import { Link, linkHref } from './link.tsx';
import { Money, Price } from './money.tsx';
import { RichText } from './rich-text.tsx';

const sizesOf = (...widths: number[]) =>
  widths.map((width) => ({ width, url: `https://img.example/a.jpg?w=${String(width)}` }));
const IMAGE: StorefrontImage = {
  id: 'med_1',
  url: 'https://img.example/a.jpg?w=1000',
  width: 1000,
  height: 500,
  alt: 'A lantern',
  focalPoint: null,
  sizes: sizesOf(320, 640, 960, 1000),
  placeholder: null,
};

function context(overrides: Partial<RenderContext> = {}): RenderContext {
  return {
    locale: 'de-DE',
    direction: 'ltr',
    formatters: createFormatters({ locale: 'de-DE', timeZone: 'Europe/Berlin' }),
    currency: 'EUR',
    mode: 'live',
    previewToken: null,
    labels: {
      salePrice: 'Sale price',
      regularPrice: 'Regular price',
      priceFrom: (price) => `From ${price}`,
    },
    text: (key) => key,
    store: { name: 'Lamp Works', customerAccounts: false, policies: [] },
    settings: {},
    ...overrides,
  };
}

let current = context();
beforeEach(() => {
  current = context();
  configureRenderContext(() => current);
});
afterEach(() => {
  configureRenderContext(null);
});

describe('the render context', () => {
  it('is what the runtime registered', () => {
    expect(renderContext()).toBe(current);
  });

  it('names the store', () => {
    expect(currentStore()).toEqual({ name: 'Lamp Works', customerAccounts: false, policies: [] });
  });

  it('fails clearly when the runtime registered none', () => {
    configureRenderContext(null);
    expect(() => renderContext()).toThrow('configureRenderContext');
  });
});

describe('Image', () => {
  it('reserves its space, offers resized versions and loads lazily', () => {
    const { container } = render(<Image image={IMAGE} sizes="50vw" />);
    const img = container.querySelector('img');
    expect(img?.getAttribute('width')).toBe('1000');
    expect(img?.getAttribute('height')).toBe('500');
    expect(img?.getAttribute('srcset')).toBe(
      [320, 640, 960, 1000]
        .map((w) => `https://img.example/a.jpg?w=${String(w)} ${String(w)}w`)
        .join(', '),
    );
    expect(img?.getAttribute('src')).toBe('https://img.example/a.jpg?w=960');
    expect(img?.getAttribute('sizes')).toBe('50vw');
    expect(img?.getAttribute('loading')).toBe('lazy');
    expect(img?.getAttribute('decoding')).toBe('async');
    expect(img?.getAttribute('fetchpriority')).toBeNull();
    expect(screen.getByAltText('A lantern')).toBe(img);
  });

  it('loads the page’s largest image at once, with high priority, announced in the head', () => {
    const markup = renderToStaticMarkup(
      <html lang="en">
        <head />
        <body>
          <Image image={IMAGE} sizes="100vw" priority className="hero" />
        </body>
      </html>,
    );
    const srcSet = [320, 640, 960, 1000]
      .map((w) => `https://img.example/a.jpg?w=${String(w)} ${String(w)}w`)
      .join(', ');
    expect(markup).toContain(
      `<head><link rel="preload" as="image" imageSrcSet="${srcSet}" imageSizes="100vw" fetchPriority="high"/></head>`,
    );
    expect(markup).toContain('loading="eager"');
    expect(markup).toContain('class="hero"');
    expect(renderToStaticMarkup(<Image image={IMAGE} sizes="100vw" />)).not.toContain('preload');
  });

  it('fills its space with the image’s color until it loads, when the API knows it', () => {
    const { container } = render(
      <Image image={{ ...IMAGE, placeholder: '#b08d57' }} sizes="100vw" />,
    );
    expect(container.querySelector('img')?.style.backgroundColor).toBe('rgb(176, 141, 87)');
    expect(renderToStaticMarkup(<Image image={IMAGE} sizes="100vw" />)).not.toContain('style');
  });

  it('frames the focal point, hides decorative images and renders nothing without an image', () => {
    const { container } = render(
      <Image image={{ ...IMAGE, focalPoint: { x: 0.25, y: 1 } }} sizes="100vw" decorative />,
    );
    const img = container.querySelector('img');
    expect(img?.style.objectPosition).toBe('25% 100%');
    expect(img?.getAttribute('alt')).toBe('');
    expect(renderToStaticMarkup(<Image image={null} sizes="100vw" />)).toBe('');
  });

  it('offers exactly the versions the API made, the widest when all are small', () => {
    const small = { ...IMAGE, width: 400, url: 'https://img.example/a.jpg?w=400' };
    const { container } = render(
      <Image image={{ ...small, sizes: sizesOf(320, 400) }} sizes="10rem" />,
    );
    const img = container.querySelector('img');
    expect(img?.getAttribute('src')).toBe('https://img.example/a.jpg?w=400');
    expect(img?.getAttribute('srcset')).toBe(
      'https://img.example/a.jpg?w=320 320w, https://img.example/a.jpg?w=400 400w',
    );
  });
});

describe('Money and Price', () => {
  it('formats money for the store’s locale from minor units', () => {
    render(<Money value={money(123_456, 'EUR')} className="amount" />);
    expect(screen.getByText('1.234,56 €').className).toBe('amount');
  });

  it('shows a price on its own when it is not on sale', () => {
    const markup = renderToStaticMarkup(
      <Price price={money(500, 'EUR')} compareAtPrice={money(500, 'EUR')} />,
    );
    // Intl separates the amount from the currency with a no-break space.
    expect(markup).toBe('<span><span>5,00\u00a0€</span></span>');
    expect(renderToStaticMarkup(<Price price={money(500, 'EUR')} />)).toBe(
      '<span><span>5,00\u00a0€</span></span>',
    );
  });

  it('names the sale price and the struck-through regular price', () => {
    render(
      <Price price={money(500, 'EUR')} compareAtPrice={money(800, 'EUR')} className="price" />,
    );
    const price = screen.getByText('5,00 €').parentElement;
    expect(price?.className).toBe('price');
    expect(price?.hasAttribute('data-sb-on-sale')).toBe(true);
    expect(price?.textContent).toBe('Sale price5,00\u00a0€ Regular price8,00\u00a0€');
    expect(screen.getByText('8,00 €').tagName).toBe('S');
    expect(screen.getByText('Sale price').style.position).toBe('absolute');
  });

  it('shows the lowest of several prices as such', () => {
    expect(renderToStaticMarkup(<Price price={money(500, 'EUR')} from />)).toBe(
      '<span><span>From 5,00\u00a0€</span></span>',
    );
  });

  it('does not compare prices in different currencies', () => {
    const markup = renderToStaticMarkup(
      <Price price={money(500, 'EUR')} compareAtPrice={money(800, 'USD')} />,
    );
    expect(markup).not.toContain('<s>');
  });
});

describe('Link', () => {
  it('links to store paths and safe addresses', () => {
    render(
      <>
        <Link to="/collections/all">All</Link>
        <Link to={{ href: 'https://example.com/a' }} className="out" aria-label="Example">
          Out
        </Link>
      </>,
    );
    expect(screen.getByRole('link', { name: 'All' }).getAttribute('href')).toBe('/collections/all');
    const out = screen.getByRole('link', { name: 'Example' });
    expect(out.getAttribute('href')).toBe('https://example.com/a');
    expect(out.className).toBe('out');
  });

  it('renders text, not a link, for no address or an unsafe one', () => {
    const markup = renderToStaticMarkup(
      <>
        <Link to={null}>None</Link>
        {/* eslint-disable-next-line @eslint-react/dom-no-script-url -- the test proves it is refused */}
        <Link to="javascript:alert(1)" className="x">
          Script
        </Link>
      </>,
    );
    expect(markup).toBe('<span>None</span><span class="x">Script</span>');
  });

  it('carries the preview token within the store while previewing', () => {
    current = context({ mode: 'draft', previewToken: 'tok 1' });
    render(<Link to="/products/lamp?variant=2#reviews">Lamp</Link>);
    expect(screen.getByRole('link', { name: 'Lamp' }).getAttribute('href')).toBe(
      '/products/lamp?variant=2&preview=tok+1#reviews',
    );
  });

  it('decides which addresses are links', () => {
    expect(linkHref('/a', null)).toBe('/a');
    expect(linkHref(' /a ', null)).toBe('/a');
    expect(linkHref('//evil.example/a', null)).toBeNull();
    expect(linkHref('/\\evil.example', null)).toBeNull();
    expect(linkHref('mailto:a@example.com', 'tok')).toBe('mailto:a@example.com');
    expect(linkHref('https://example.com/?a=1', 'tok')).toBe('https://example.com/?a=1');
    expect(linkHref('data:text/html,x', null)).toBeNull();
    expect(linkHref('not an address', null)).toBeNull();
    expect(linkHref('/search?preview=old', 'new')).toBe('/search?preview=new');
  });
});

describe('Form', () => {
  it('submits to a store path', () => {
    expect(
      renderToStaticMarkup(
        <Form action="/search" role="search" aria-label="Search" className="f" id="s">
          <input name="q" />
        </Form>,
      ),
    ).toBe(
      '<form id="s" class="f" role="search" aria-label="Search" action="/search" method="get">' +
        '<input name="q"/></form>',
    );
  });

  it('carries the preview token: in a hidden field for GET, in the address for POST', () => {
    current = context({ mode: 'draft', previewToken: 'tok' });
    expect(renderToStaticMarkup(<Form action="/search">x</Form>)).toBe(
      '<form action="/search" method="get"><input type="hidden" name="preview" value="tok"/>x</form>',
    );
    expect(
      renderToStaticMarkup(
        <Form action="/cart/add" method="post">
          x
        </Form>,
      ),
    ).toBe('<form action="/cart/add?preview=tok" method="post">x</form>');
  });

  it('refuses an action outside the store', () => {
    expect(() => renderToStaticMarkup(<Form action="//evil.example/a">x</Form>)).toThrow(
      'path of the store',
    );
  });
});

describe('RichText', () => {
  it('renders sanitized HTML, and nothing when there is none', () => {
    const html = '<p>Folded from <strong>rice paper</strong>.</p>' as RichTextHtml;
    expect(renderToStaticMarkup(<RichText html={html} className="rte" />)).toBe(
      '<div class="rte"><p>Folded from <strong>rice paper</strong>.</p></div>',
    );
    expect(renderToStaticMarkup(<RichText html={null} />)).toBe('');
    expect(renderToStaticMarkup(<RichText html={'' as RichTextHtml} />)).toBe('');
  });
});

describe('editor attributes', () => {
  it('marks sections and blocks for the editor', () => {
    const block = {
      id: 'b1',
      type: 'heading',
      attributes: blockAttributes({ id: 'b1', type: 'heading' }),
    };
    expect(
      renderToStaticMarkup(
        <SectionFrame id="s1" type="hero">
          <Block block={block} as="li" className="item">
            x
          </Block>
          <Block block={block}>y</Block>
        </SectionFrame>,
      ),
    ).toBe(
      '<div data-sb-section-id="s1" data-sb-section-type="hero">' +
        '<li data-sb-block-id="b1" data-sb-block-type="heading" class="item">x</li>' +
        '<div data-sb-block-id="b1" data-sb-block-type="heading">y</div></div>',
    );
  });

  it('keeps the data attributes a theme gives a block, but none in place of the editor’s', () => {
    const block = { attributes: blockAttributes({ id: 'b1', type: 'tile' }) };
    expect(
      renderToStaticMarkup(
        <Block block={block} data-scheme="accent" data-wide={undefined} data-sb-block-id="other">
          x
        </Block>,
      ),
    ).toBe('<div data-scheme="accent" data-sb-block-id="b1" data-sb-block-type="tile">x</div>');
  });

  const marked = () =>
    renderToStaticMarkup(
      <section
        {...editableAttributes({ 'data-scheme': 'colorScheme', 'data-alignment': 'alignment' })}
      >
        <h2 {...editable('heading')}>Hi</h2>
        <RichText html={'<p>x</p>' as RichTextHtml} setting="body" />
        <Link to="/a" setting="label">
          More
        </Link>
        <Link to={null} setting="label">
          More
        </Link>
      </section>,
    );

  it('marks where settings show, for the editor’s preview (P5.3.3)', () => {
    current = context({ mode: 'draft' });
    expect(marked()).toBe(
      '<section data-sb-setting-attributes="data-scheme=colorScheme data-alignment=alignment">' +
        '<h2 data-sb-setting="heading">Hi</h2>' +
        '<div data-sb-setting="body"><p>x</p></div>' +
        '<a href="/a" data-sb-setting="label">More</a>' +
        '<span data-sb-setting="label">More</span></section>',
    );
  });

  it('leaves live pages without the marks', () => {
    expect(marked()).toBe(
      '<section><h2>Hi</h2><div><p>x</p></div><a href="/a">More</a><span>More</span></section>',
    );
  });
});

describe('the fixture theme’s components', () => {
  it('render with the primitives', () => {
    const { hero, 'featured-collection': featured } = theme.sections;
    const Hero = hero?.Component as (props: object) => ReactNode;
    const markup = renderToStaticMarkup(
      Hero({
        section: { id: 'h', type: 'hero' },
        settings: { image: IMAGE, alignment: 'center' },
        blocks: [
          {
            id: 'a',
            type: 'heading',
            settings: { text: 'Hi' },
            attributes: blockAttributes({ id: 'a', type: 'heading' }),
          },
          {
            id: 'b',
            type: 'button',
            settings: { label: 'Shop', link: { href: '/collections/all' } },
            attributes: blockAttributes({ id: 'b', type: 'button' }),
          },
          {
            id: 'c',
            type: 'text',
            settings: { body: null },
            attributes: blockAttributes({ id: 'c', type: 'text' }),
          },
        ],
        data: null,
      }),
    );
    expect(markup).toContain('<a href="/collections/all">Shop</a>');
    expect(markup).toContain('data-sb-block-id="a"');
    const Featured = featured?.Component as (props: object) => ReactNode;
    expect(
      renderToStaticMarkup(
        Featured({
          section: { id: 'f', type: 'featured-collection' },
          settings: { heading: 'Featured', columns: '3' },
          blocks: [],
          data: null,
        }),
      ),
    ).toBe('<section><h2>Featured</h2><ul data-columns="3"></ul></section>');
  });
});
