import { describe, expect, it } from 'vitest';

import { IDS } from '../../test/corpus.ts';
import {
  ELEMENT_CSS_MAX_LENGTH,
  isBalancedCss,
  parseLength,
  shownStyle,
  STYLE_PARTS_MAX,
  STYLE_PROPERTIES,
  styleFonts,
  styleImages,
  styleIssues,
  stylesMarkedParts,
  themeColor,
  themeColorOf,
} from './element-style.ts';

const CONTEXT = { themeColors: ['accent'] };
const codesOf = (style: unknown) =>
  styleIssues(style, CONTEXT).map(({ path, problem }) => `${path.join('.')}: ${problem.code}`);

const FULL = {
  base: {
    paddingBlockStart: '24px',
    marginInlineEnd: '-1.5rem',
    color: 'theme:accent',
    backgroundColor: '#ff008080',
    fontFamily: 'inter',
    fontWeight: '600',
    lineHeight: 1.4,
    backgroundImage: { mediaId: IDS.media, focalPoint: { x: 0.2, y: 0.8 } },
    backgroundGradient: { from: '#000000', to: 'theme:accent', angle: 90 },
    shadow: { x: 0, y: 4, blur: 12, spread: 0, color: '#00000033', inset: true },
    hidden: false,
  },
  tablet: { fontSize: '2rem' },
  mobile: { hidden: true },
  hover: { scale: 105 },
  parts: { heading: { base: { fontSize: '3rem' } }, '@images': { hover: { scale: 110 } } },
  animation: { name: 'rise', duration: 400, delay: 100 },
  transition: 300,
  css: '& a { color: red; }',
};

describe('styleIssues (ADR-031)', () => {
  it('accepts every kind of value, for every state and for parts', () => {
    expect(styleIssues(FULL, CONTEXT)).toEqual([]);
    expect(styleIssues({}, CONTEXT)).toEqual([]);
  });

  it.each([
    ['not an object', [], [': invalid_type']],
    ['an unknown member', { extra: 1 }, ['extra: unknown_key']],
    ['a state that is no set of rules', { base: 1 }, ['base: invalid_type']],
    ['an unknown property', { base: { position: 'fixed' } }, ['base.position: unknown_key']],
    [
      'a property of every object',
      { base: { constructor: '1px' } },
      ['base.constructor: unknown_key'],
    ],
    ['a length without a unit', { base: { gap: '12' } }, ['base.gap: invalid_format']],
    ['a length that is a number', { base: { gap: 12 } }, ['base.gap: invalid_type']],
    [
      'a unit the property does not take',
      { base: { height: '50%' } },
      ['base.height: invalid_format'],
    ],
    [
      'a negative padding',
      { base: { paddingBlockEnd: '-1px' } },
      ['base.paddingBlockEnd: too_small'],
    ],
    ['CSS in a length', { base: { gap: '1px;color:red' } }, ['base.gap: invalid_format']],
    ['CSS in a color', { base: { color: 'red;}' } }, ['base.color: invalid_format']],
    ['a color that is a number', { base: { color: 1 } }, ['base.color: invalid_type']],
    ['a color the theme lacks', { base: { color: 'theme:gone' } }, ['base.color: not_an_option']],
    ['a number too big', { hover: { scale: 900 } }, ['hover.scale: too_big']],
    ['a number that is none', { base: { opacity: Number.NaN } }, ['base.opacity: invalid_type']],
    ['an unknown choice', { base: { textAlign: 'left' } }, ['base.textAlign: not_an_option']],
    ['a choice that is a number', { base: { fontWeight: 700 } }, ['base.fontWeight: invalid_type']],
    ['a flag that is text', { base: { hidden: 'yes' } }, ['base.hidden: invalid_type']],
    [
      'a font outside the catalog',
      { base: { fontFamily: 'comic' } },
      ['base.fontFamily: not_an_option'],
    ],
    ['a font that is a number', { base: { fontFamily: 1 } }, ['base.fontFamily: invalid_type']],
    [
      'an image by address',
      { base: { backgroundImage: { url: 'https://example.com/a.png' } } },
      ['base.backgroundImage.url: unknown_key'],
    ],
    [
      'half a gradient',
      { base: { backgroundGradient: { from: '#000000' } } },
      ['base.backgroundGradient.to: invalid_type'],
    ],
    [
      'a shadow with more',
      { base: { shadow: { x: 1, extra: 1 } } },
      ['base.shadow.extra: unknown_key'],
    ],
    ['a shadow that is text', { base: { shadow: '0 0 1px red' } }, ['base.shadow: invalid_type']],
    ['parts that are a list', { parts: [] }, ['parts: invalid_type']],
    [
      'an unknown part',
      { parts: { '@video': {}, 'a b': {} } },
      ['parts.@video: unknown_key', 'parts.a b: unknown_key'],
    ],
    ['a part that is no set', { parts: { heading: 1 } }, ['parts.heading: invalid_type']],
    [
      'an unknown state of a part',
      { parts: { heading: { focus: {} } } },
      ['parts.heading.focus: unknown_key'],
    ],
    ['an unknown entrance', { animation: { name: 'spin' } }, ['animation.name: not_an_option']],
    [
      'an entrance without end',
      { animation: { name: 'fade', duration: 60_000 } },
      ['animation.duration: too_big'],
    ],
    ['a slow transition', { transition: 5_000 }, ['transition: too_big']],
    ['CSS that is a number', { css: 1 }, ['css: invalid_type']],
    ['CSS too long', { css: 'a'.repeat(ELEMENT_CSS_MAX_LENGTH + 1) }, ['css: too_long']],
    ['CSS that loads more', { css: '@import "a.css";' }, ['css: css_not_allowed']],
    [
      'CSS that leaves the element',
      { css: 'color:red } body { display:none' },
      ['css: invalid_format'],
    ],
  ])('refuses %s', (_, style, expected) => {
    expect(codesOf(style)).toEqual(expected);
  });

  it('refuses more parts than an element has', () => {
    const parts = Object.fromEntries(
      Array.from({ length: STYLE_PARTS_MAX + 1 }, (_, index) => [`part${String(index)}`, {}]),
    );
    expect(codesOf({ parts })).toEqual(['parts: too_many']);
  });
});

describe('isBalancedCss', () => {
  it.each([
    ['', true],
    ['a { b: c(d[e]) }', true],
    ['content: "}"; /* } */', true],
    [String.raw`content: '\'}'`, true],
    [String.raw`\} color: red`, true],
    ['a {', false],
    ['}', false],
    ['a ( { ) }', false],
    ['/* open', false],
    ['content: "open', false],
    ['content: "open\n}', false],
    ['color: red\\', false],
    ['content: "a\\', false],
  ])('%j: %s', (css, balanced) => {
    expect(isBalancedCss(css)).toBe(balanced);
  });
});

describe('shownStyle', () => {
  it('keeps a valid style as it is', () => {
    expect(shownStyle(FULL, CONTEXT)).toEqual(FULL);
  });

  it('leaves out only what is not valid any more', () => {
    expect(
      shownStyle(
        {
          base: { color: 'theme:gone', gap: '1px', shadow: { x: 1 } },
          parts: { heading: { base: { color: 'nope', fontSize: '2rem' }, focus: {} }, 'a b': {} },
          animation: { name: 'rise', duration: 1 },
          css: '}',
        },
        CONTEXT,
      ),
    ).toEqual({ base: { gap: '1px' }, parts: { heading: { base: { fontSize: '2rem' } } } });
  });

  it('is nothing for nothing', () => {
    expect(shownStyle(undefined, CONTEXT)).toBeNull();
    expect(shownStyle('red', CONTEXT)).toBeNull();
    expect(shownStyle({ css: '}' }, CONTEXT)).toBeNull();
  });
});

describe('what a style names', () => {
  it('finds its fonts and images in every state and part', () => {
    const image = { mediaId: IDS.media };
    const style = {
      base: { fontFamily: 'inter', backgroundImage: image },
      parts: { text: { mobile: { fontFamily: 'lora' } } },
    };
    expect(styleFonts(style)).toEqual(['inter', 'lora']);
    expect(styleImages(style)).toEqual([image]);
  });

  it('says whether it needs the marks of the theme on a live page', () => {
    expect(stylesMarkedParts({ parts: { '@text': {} } })).toBe(false);
    expect(stylesMarkedParts({ parts: { heading: {} } })).toBe(true);
    expect(stylesMarkedParts({})).toBe(false);
  });

  it('reads lengths and colors of the theme', () => {
    expect(parseLength('-1.5rem')).toEqual({ size: -1.5, unit: 'rem' });
    expect(parseLength('auto')).toBeNull();
    expect(parseLength(3)).toBeNull();
    expect(themeColorOf(themeColor('colorAccent'))).toBe('colorAccent');
    expect(themeColorOf('#000000')).toBeNull();
    expect(Object.keys(STYLE_PROPERTIES)).toContain('paddingBlockStart');
  });
});
