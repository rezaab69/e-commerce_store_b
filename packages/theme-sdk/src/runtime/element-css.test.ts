import { describe, expect, it } from 'vitest';

import { IDS } from '../../test/corpus.ts';
import type { StorefrontImage } from '../data/types.ts';
import {
  ENTRANCES,
  type InstanceStyle,
  isBalancedCss,
  STYLE_PARTS,
  STYLE_PROPERTIES,
} from '../document/element-style.ts';
import { elementCss, elementSelector, styleDefinitions, styleKey } from './element-css.ts';

const OWN = '[data-sb-style="p-hero"]'.repeat(3);
const SECTION = `${OWN}>:not(style,script,template,link,.skip-link)`;
const cssOf = (style: InstanceStyle, blockId?: string) =>
  elementCss({ key: 'p-hero', blockId }, style);

describe('the CSS of an element (ADR-031)', () => {
  it('names a section across the page and its groups, and a block in it', () => {
    expect(['index', 'group.header', 'group.footer'].map((key) => styleKey(key, 'a'))).toEqual([
      'p-a',
      'h-a',
      'f-a',
    ]);
    expect(elementSelector({ key: 'p-hero' })).toBe(SECTION);
    expect(elementSelector({ key: 'p-hero', blockId: 'b' })).toBe(`${OWN} [data-sb-block-id="b"]`);
  });

  it('writes a value for every screen, for narrower ones and under the pointer', () => {
    expect(
      cssOf({
        base: { paddingBlockStart: '24px', color: 'theme:colorAccent' },
        tablet: { paddingBlockStart: '16px' },
        mobile: { paddingBlockStart: '8px' },
      }),
    ).toBe(
      `${SECTION}{padding-block-start:24px;color:var(--sb-color-accent)}` +
        `@media (max-width:1023.98px){${SECTION}{padding-block-start:16px}}` +
        `@media (max-width:767.98px){${SECTION}{padding-block-start:8px}}`,
    );
    const hover = cssOf({ hover: { scale: 105 }, transition: 300 });
    expect(hover).toContain(`@media (hover:hover){${SECTION}:hover{scale:1.05}}`);
    expect(hover).toContain('(prefers-reduced-motion:no-preference)');
    expect(hover).toContain('transition-duration:300ms');
    expect(cssOf({ hover: { scale: 105 }, transition: 0 })).not.toContain('transition');
  });

  it('writes what several values make together from all that apply', () => {
    const css = cssOf({
      base: {
        offsetX: '10px',
        offsetY: '5px',
        blur: 2,
        borderWidth: '1px',
        borderColor: '#000000',
      },
      mobile: { offsetY: '0px', brightness: 50, borderSides: 'start' },
    });
    expect(css).toContain('translate:10px 5px');
    expect(css).toContain(`[dir="rtl"] :is(${SECTION}){translate:-10px 5px}`);
    expect(css).toContain('translate:10px 0px');
    expect(css).toContain('filter:blur(2px) brightness(0.5)');
    expect(css).toContain(
      'border-block-width:1px 1px;border-inline-width:1px 1px;border-style:solid',
    );
    expect(css).toContain('border-block-width:0 0;border-inline-width:1px 0');
  });

  it('hides on each screen by itself', () => {
    const rule = `${SECTION}{display:none!important}`;
    expect(cssOf({ base: { hidden: true } })).toBe(rule);
    expect(cssOf({ mobile: { hidden: true } })).toBe(`@media (max-width:767.98px){${rule}}`);
    expect(cssOf({ base: { hidden: true }, mobile: { hidden: false } })).toBe(
      `@media not all and (max-width:1023.98px){${rule}}` +
        `@media (max-width:1023.98px) and (min-width:768px){${rule}}`,
    );
    expect(cssOf({ base: { hidden: false } })).toBe('');
  });

  it('lays a gradient over a picture, which the page defines', () => {
    const css = cssOf({
      base: {
        backgroundGradient: { from: '#00000080', to: 'theme:accent', angle: 45 },
        backgroundImage: { mediaId: IDS.media, focalPoint: { x: 0.25, y: 1 } },
      },
    });
    expect(css).toContain(
      `background-image:linear-gradient(45deg,#00000080,var(--sb-accent)),var(--sb-media-${IDS.media},none)`,
    );
    expect(css).toContain('background-size:cover;background-repeat:no-repeat');
    expect(css).toContain('background-position:25% 100%');
  });

  it('styles a part the theme marks, but not one of the same name in a block', () => {
    const parts = { heading: { base: { fontSize: '3rem' } } };
    expect(cssOf({ parts })).toBe(
      `${OWN} [data-sb-setting="heading"]:not([data-sb-block-id],[data-sb-block-id] *){font-size:3rem}`,
    );
    const block = `${OWN} [data-sb-block-id="b"]`;
    expect(cssOf({ parts }, 'b')).toBe(
      `${block}[data-sb-setting="heading"],${block} [data-sb-setting="heading"]{font-size:3rem}`,
    );
  });

  it('shapes a picture and what clips it, and answers to a pointer on its card', () => {
    const css = cssOf({
      parts: {
        '@images': { base: { aspectRatio: '4/3', borderRadius: '12px' }, hover: { scale: 110 } },
      },
    });
    expect(css).toContain(`${OWN} :has(>img){aspect-ratio:auto;border-radius:12px}`);
    expect(css).toContain(`${OWN} img{block-size:auto}`);
    expect(css).toContain(':is(li article,.card):hover img{scale:1.1}');
  });

  it('enters once the page is there, and waits only where a script says so', () => {
    const css = cssOf({ animation: { name: 'slide-start' } });
    expect(css).toContain('@keyframes sb-enter-slide-start');
    expect(css).toContain('600ms cubic-bezier(.2,.7,.2,1) 0ms backwards');
    expect(css).toContain(`:is(${SECTION})[data-sb-wait]{animation:none;opacity:0}`);
    expect(css).toContain('(prefers-reduced-motion:no-preference)');
  });

  it('nests the element’s own CSS last', () => {
    expect(cssOf({ base: { gap: '1px' }, css: '& a { color: red }' })).toBe(
      `${SECTION}{gap:1px}${SECTION}{& a { color: red }}`,
    );
    expect(cssOf({ css: '  ' })).toBe('');
  });

  it('writes balanced rules for every property, state and part', () => {
    const samples: Readonly<Record<string, unknown>> = {
      length: '4px',
      number: 12,
      flag: true,
      color: '#112233',
      font: 'inter',
      image: { mediaId: IDS.media },
      gradient: { from: '#000000', to: '#ffffff', angle: 0 },
      shadow: { x: 1, y: 2, blur: 3, spread: 4, color: 'theme:accent', inset: true },
    };
    for (const [key, property] of Object.entries(STYLE_PROPERTIES)) {
      const options = property.kind === 'choice' ? property.options : [samples[property.kind]];
      for (const value of options) {
        const rules = { [key]: value };
        // Its companions, without which some say nothing.
        const base = key.startsWith('border')
          ? { borderWidth: '1px', ...rules }
          : key.startsWith('background')
            ? { backgroundImage: samples.image, ...rules }
            : rules;
        const set = { base, tablet: base, mobile: base, hover: base };
        const css = cssOf({
          ...set,
          parts: Object.fromEntries([...STYLE_PARTS, 'heading'].map((part) => [part, set])),
        });
        expect(css, key).not.toBe('');
        expect(css, key).not.toMatch(/undefined|NaN|\[object/);
        expect(isBalancedCss(css), key).toBe(true);
      }
    }
    for (const name of ENTRANCES) expect(isBalancedCss(cssOf({ animation: { name } }))).toBe(true);
  });
});

describe('styleDefinitions', () => {
  const image = (url: string): StorefrontImage => ({
    id: IDS.media,
    url,
    width: 2400,
    height: 900,
    alt: '',
    focalPoint: null,
    placeholder: null,
    sizes: [
      { width: 400, url: `${url}?400` },
      { width: 800, url: `${url}?800` },
      { width: 1600, url: `${url}?1600` },
    ],
  });

  it('gives fonts their stack, and pictures an address for wide and for narrow screens', () => {
    const css = styleDefinitions(new Map([['inter', '"inter", sans-serif']]), [
      image('https://img.example/a.jpg'),
    ]);
    const name = `--sb-media-${IDS.media}`;
    expect(css).toBe(
      `:root{--sb-face-inter:"inter", sans-serif;${name}:url("https://img.example/a.jpg?1600")}` +
        `@media (max-width:767.98px){:root{${name}:url("https://img.example/a.jpg?800")}}`,
    );
    expect(styleDefinitions(new Map(), [])).toBe('');
    expect(styleDefinitions(new Map([['inter', 'serif']]), [])).toBe(
      ':root{--sb-face-inter:serif}',
    );
  });

  it('takes the largest there is, and lets no address end the string', () => {
    const small = { ...image('x'), sizes: [{ width: 300, url: 'a")}</style>\\' }] };
    const css = styleDefinitions(new Map(), [small]);
    expect(css).toContain('url("a\\22 )}\\3c /style\\3e \\5c ")');
    expect(styleDefinitions(new Map(), [{ ...image('whole.jpg'), sizes: [] }])).toContain(
      'url("whole.jpg")',
    );
  });
});
