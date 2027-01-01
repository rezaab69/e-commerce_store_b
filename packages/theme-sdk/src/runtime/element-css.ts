// The CSS of an element's own style (ADR-031; storefront §5.1), for the page the server renders and
// for the editor's preview, which shows a change before the server does. The selectors rest on the
// attributes every section and block carries, not on a theme's classes, and count for more than a
// theme's rules, so what a merchant sets on one element wins without `!important`, and the
// store's custom CSS can still be stronger. Every value was checked (`shownStyle`).
import type { StorefrontImage } from '../data/types.ts';
import {
  ANIMATION_LIMITS,
  type EntranceAnimation,
  type GradientValue,
  type InstanceStyle,
  parseLength,
  type ShadowValue,
  STYLE_BREAKPOINTS,
  STYLE_STATES,
  type StyleRules,
  type StyleSet,
  themeColorOf,
} from '../document/element-style.ts';
import type { ImageValue } from '../settings.ts';
import { variableName } from './style-variables.ts';

/** On the frame of a section: names it across the page's template and its section groups. */
export const STYLE_ATTRIBUTE = 'data-sb-style';
/** On an element that waits to be scrolled to before it enters. */
export const WAITING_ATTRIBUTE = 'data-sb-wait';

/** What `STYLE_ATTRIBUTE` holds: identifiers are unique only within their template. */
export function styleKey(templateKey: string, sectionId: string): string {
  const place = templateKey === 'group.header' ? 'h' : templateKey === 'group.footer' ? 'f' : 'p';
  return `${place}-${sectionId}`;
}

export interface StyledElement {
  /** The section's `styleKey`. */
  readonly key: string;
  /** For a block of it. */
  readonly blockId?: string | undefined;
}

/** Three times: more than a theme's classes. Keys hold letters, digits, `-` and `_` only. */
const within = (key: string): string => `[${STYLE_ATTRIBUTE}="${key}"]`.repeat(3);

/** Not an element of the section's own: what React streams with, and the way past the header. */
const NOT_OWN = ':not(style,script,template,link,.skip-link)';

/** The selector of the element itself. A section's frame holds what its component renders. */
export function elementSelector({ key, blockId }: StyledElement): string {
  return blockId === undefined
    ? `${within(key)}>${NOT_OWN}`
    : `${within(key)} [data-sb-block-id="${blockId}"]`;
}

/** An article in a list, whatever a theme calls it; not the text of a page. */
const CARD = ':is(li article,.card)';
const PARTS: Readonly<Record<string, string>> = {
  '@headings': ':is(h1,h2,h3,h4,h5,h6)',
  '@text': ':is(p,li,dd,dt,blockquote,figcaption)',
  '@buttons': ':is(.button,[type="submit"])',
  '@images': 'img',
  '@cards': CARD,
};

function rootOf({ key, blockId }: StyledElement): string {
  return blockId === undefined ? within(key) : `${within(key)} [data-sb-block-id="${blockId}"]`;
}

interface Selectors {
  readonly own: string;
  readonly hover: string;
  /** Around an image: a theme may shape and clip the picture there. */
  readonly around: string | null;
}

function selectorsOf(element: StyledElement, part: string | null): Selectors {
  if (part === null) {
    const own = elementSelector(element);
    return { own, hover: `${own}:hover`, around: null };
  }
  const root = rootOf(element);
  const known = Object.hasOwn(PARTS, part) ? PARTS[part] : undefined;
  if (known !== undefined) {
    const own = `${root} ${known}`;
    if (part !== '@images') return { own, hover: `${own}:hover`, around: null };
    // The link of a card covers its picture, which the pointer then never reaches.
    return {
      own,
      hover: `${own}:hover,${root} ${CARD}:hover img`,
      around: `${root} :has(>img)`,
    };
  }
  const mark = `[data-sb-setting="${part}"]`;
  const own =
    element.blockId === undefined
      ? // A block of the section may have a setting of the same name.
        `${root} ${mark}:not([data-sb-block-id],[data-sb-block-id] *)`
      : `${root}${mark},${root} ${mark}`;
  return { own, hover: `:is(${own}):hover`, around: null };
}

const colorOf = (value: string): string => {
  const setting = themeColorOf(value);
  return setting === null ? value : `var(${variableName(setting)})`;
};

/** Custom properties that the page defines (`styleDefinitions`): none until the server has them. */
const fontVariable = (id: string): string => `--sb-face-${id}`;
const imageVariable = (mediaId: string): string => `--sb-media-${mediaId}`;

function gradientOf({ from, to, angle }: GradientValue): string {
  return `linear-gradient(${String(angle)}deg,${colorOf(from)},${colorOf(to)})`;
}

function shadowOf({ x, y, blur, spread, color, inset }: ShadowValue): string {
  const lengths = [x, y, blur, spread].map((pixels) => `${String(pixels)}px`).join(' ');
  return `${inset === true ? 'inset ' : ''}${lengths} ${colorOf(color)}`;
}

const PLACEMENTS: Readonly<Record<string, string>> = {
  start: 'margin-inline:0 auto;justify-self:start',
  center: 'margin-inline:auto;justify-self:center',
  end: 'margin-inline:auto 0;justify-self:end',
};

/** Which sides have a border: above, below, at the start and at the end. */
const SIDES: Readonly<Record<string, readonly [0 | 1, 0 | 1, 0 | 1, 0 | 1]>> = {
  all: [1, 1, 1, 1],
  top: [1, 0, 0, 0],
  bottom: [0, 1, 0, 0],
  start: [0, 0, 1, 0],
  end: [0, 0, 0, 1],
  block: [1, 1, 0, 0],
  inline: [0, 0, 1, 1],
};

/** Properties that are one declaration with the value as it is. */
const PLAIN: Readonly<Record<string, string>> = {
  width: 'inline-size',
  maxWidth: 'max-inline-size',
  height: 'block-size',
  minHeight: 'min-block-size',
  overflow: 'overflow',
  paddingBlockStart: 'padding-block-start',
  paddingBlockEnd: 'padding-block-end',
  paddingInlineStart: 'padding-inline-start',
  paddingInlineEnd: 'padding-inline-end',
  marginBlockStart: 'margin-block-start',
  marginBlockEnd: 'margin-block-end',
  marginInlineStart: 'margin-inline-start',
  marginInlineEnd: 'margin-inline-end',
  gap: 'gap',
  fontSize: 'font-size',
  fontWeight: 'font-weight',
  fontStyle: 'font-style',
  lineHeight: 'line-height',
  letterSpacing: 'letter-spacing',
  textAlign: 'text-align',
  textTransform: 'text-transform',
  textDecoration: 'text-decoration',
  borderRadius: 'border-radius',
  objectFit: 'object-fit',
};

/** Properties that make one declaration together, and are written again when any of them changes. */
const BORDER = ['borderWidth', 'borderSides', 'borderStyle', 'borderColor'];
const BACKGROUND = ['backgroundImage', 'backgroundGradient', 'backgroundSize', 'backgroundRepeat'];
const FILTER = ['blur', 'brightness', 'contrast', 'saturation'];

const text = (rules: StyleRules, key: string): string | undefined => {
  const value = rules[key];
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : undefined;
};

/** `X Y` to move an element by, towards the end of the line; `mirrored` where that is the left. */
function translation(rules: StyleRules, mirrored = false): string {
  const x = text(rules, 'offsetX') ?? '0px';
  const { size, unit } = parseLength(x) ?? { size: 0, unit: 'px' };
  return `translate:${mirrored ? `${String(-size)}${unit}` : x} ${text(rules, 'offsetY') ?? '0px'}`;
}

function borderOf(rules: StyleRules): string[] {
  const { borderWidth: width, borderColor: color } = rules;
  const style = text(rules, 'borderStyle');
  const declarations: string[] = [];
  if (typeof width === 'string') {
    const sides = SIDES[text(rules, 'borderSides') ?? 'all'] ?? [1, 1, 1, 1];
    const [top, bottom, start, end] = sides.map((side) => (side === 1 ? width : '0'));
    declarations.push(
      `border-block-width:${String(top)} ${String(bottom)}`,
      `border-inline-width:${String(start)} ${String(end)}`,
      `border-style:${style ?? 'solid'}`,
    );
  } else if (style !== undefined) {
    declarations.push(`border-style:${style}`);
  }
  if (typeof color === 'string') declarations.push(`border-color:${colorOf(color)}`);
  return declarations;
}

function backgroundOf(rules: StyleRules): string[] {
  const image = rules.backgroundImage as ImageValue | undefined;
  const gradient = rules.backgroundGradient as GradientValue | undefined;
  // The gradient lies over the picture, which it may tint.
  const layers = [
    ...(gradient === undefined ? [] : [gradientOf(gradient)]),
    ...(image === undefined ? [] : [`var(${imageVariable(image.mediaId)},none)`]),
  ];
  if (layers.length === 0) return [];
  const { x = 0.5, y = 0.5 } = image?.focalPoint ?? {};
  return [
    `background-image:${layers.join(',')}`,
    `background-size:${text(rules, 'backgroundSize') ?? 'cover'}`,
    `background-repeat:${text(rules, 'backgroundRepeat') ?? 'no-repeat'}`,
    `background-position:${String(x * 100)}% ${String(y * 100)}%`,
  ];
}

function filterOf(rules: StyleRules): string {
  const { blur, brightness, contrast, saturation } = rules;
  const percent = (name: string, value: unknown) =>
    typeof value === 'number' ? [`${name}(${String(value / 100)})`] : [];
  const functions = [
    ...(typeof blur === 'number' ? [`blur(${String(blur)}px)`] : []),
    ...percent('brightness', brightness),
    ...percent('contrast', contrast),
    ...percent('saturate', saturation),
  ];
  return `filter:${functions.join(' ')}`;
}

/** The declarations of the properties in `changed`, whose values are in `rules`. */
function declarationsOf(rules: StyleRules, changed: ReadonlySet<string>): string[] {
  const has = (...keys: readonly string[]) => keys.some((key) => changed.has(key));
  const declarations: string[] = [];
  const placement = text(rules, 'placement');
  // Before the margins, which are stronger.
  if (has('placement') && placement !== undefined) declarations.push(PLACEMENTS[placement] ?? '');
  for (const [key, property] of Object.entries(PLAIN)) {
    const value = text(rules, key);
    if (has(key) && value !== undefined) declarations.push(`${property}:${value}`);
  }
  if (has('offsetX', 'offsetY')) declarations.push(translation(rules));
  if (has('columnSpan')) declarations.push(`grid-column:span ${String(rules.columnSpan)}`);
  if (has('layer')) declarations.push('position:relative', `z-index:${String(rules.layer)}`);
  if (has('fontFamily')) {
    declarations.push(`font-family:var(${fontVariable(text(rules, 'fontFamily') ?? '')})`);
  }
  for (const [key, property] of [
    ['color', 'color'],
    ['backgroundColor', 'background-color'],
  ] as const) {
    const value = rules[key];
    if (has(key) && typeof value === 'string') declarations.push(`${property}:${colorOf(value)}`);
  }
  if (has(...BACKGROUND)) declarations.push(...backgroundOf(rules));
  if (has(...BORDER)) declarations.push(...borderOf(rules));
  if (has('shadow')) declarations.push(`box-shadow:${shadowOf(rules.shadow as ShadowValue)}`);
  if (has('opacity')) declarations.push(`opacity:${String(Number(rules.opacity) / 100)}`);
  if (has(...FILTER)) declarations.push(filterOf(rules));
  if (has('backdropBlur')) {
    const value = `blur(${String(rules.backdropBlur)}px)`;
    declarations.push(`-webkit-backdrop-filter:${value}`, `backdrop-filter:${value}`);
  }
  if (has('rotation')) declarations.push(`rotate:${String(rules.rotation)}deg`);
  if (has('scale')) declarations.push(`scale:${String(Number(rules.scale) / 100)}`);
  if (has('aspectRatio')) declarations.push(`aspect-ratio:${String(rules.aspectRatio)}`);
  return declarations;
}

/** The media queries of the states that have one; a phone is also a narrow tablet. */
const QUERIES: Readonly<Record<(typeof STYLE_STATES)[number], string | null>> = {
  base: null,
  tablet: `(max-width:${String(STYLE_BREAKPOINTS.tablet)}px)`,
  mobile: `(max-width:${String(STYLE_BREAKPOINTS.mobile)}px)`,
  hover: '(hover:hover)',
};

const inQuery = (query: string | null, css: string): string =>
  query === null || css === '' ? css : `@media ${query}{${css}}`;

/** Each screen by itself: what is hidden on one may be shown on a narrower one. */
function hiddenCss(selector: string, { base, tablet, mobile }: StyleSet): string {
  const wide = base?.hidden === true;
  const middle = (tablet?.hidden ?? wide) === true;
  const narrow = (mobile?.hidden ?? middle) === true;
  const rule = `${selector}{display:none!important}`;
  if (wide && middle && narrow) return rule;
  const { tablet: tabletMost, mobile: mobileMost } = STYLE_BREAKPOINTS;
  return [
    wide ? inQuery(`not all and (max-width:${String(tabletMost)}px)`, rule) : '',
    middle
      ? inQuery(
          `(max-width:${String(tabletMost)}px) and (min-width:${String(mobileMost + 0.02)}px)`,
          rule,
        )
      : '',
    narrow ? inQuery(QUERIES.mobile, rule) : '',
  ].join('');
}

const SHAPED = ['aspectRatio', 'borderRadius'];

function setCss({ own, hover, around }: Selectors, set: StyleSet, transition: number): string {
  let effective: StyleRules = {};
  const css = STYLE_STATES.map((state) => {
    const rules = set[state];
    if (rules === undefined) return '';
    effective = { ...effective, ...rules };
    const changed = new Set(Object.keys(rules));
    const selector = state === 'hover' ? hover : own;
    const declarations = declarationsOf(effective, changed);
    let written = declarations.length === 0 ? '' : `${selector}{${declarations.join(';')}}`;
    if (changed.has('offsetX')) {
      written += `[dir="rtl"] :is(${selector}){${translation(effective, true)}}`;
    }
    if (around !== null && state !== 'hover' && SHAPED.some((key) => changed.has(key))) {
      const radius = text(effective, 'borderRadius');
      written += `${around}{${[
        ...(changed.has('aspectRatio') ? ['aspect-ratio:auto'] : []),
        ...(changed.has('borderRadius') && radius !== undefined ? [`border-radius:${radius}`] : []),
      ].join(';')}}`;
      if (changed.has('aspectRatio')) written += `${own}{block-size:auto}`;
    }
    return inQuery(QUERIES[state], written);
  }).join('');
  const moving =
    set.hover === undefined || transition === 0
      ? ''
      : inQuery(
          '(prefers-reduced-motion:no-preference)',
          `${own}{transition-duration:${String(transition)}ms;transition-property:color,background-color,` +
            'border-color,box-shadow,opacity,filter,translate,rotate,scale,border-radius}',
        );
  return moving + css + hiddenCss(own, set);
}

/** Where an element enters from. `--sb-inline` is 1, or -1 where a line runs to the left. */
const FROM: Readonly<Record<EntranceAnimation['name'], string>> = {
  fade: 'opacity:0',
  rise: 'opacity:0;transform:translateY(2rem)',
  fall: 'opacity:0;transform:translateY(-2rem)',
  'slide-start': 'opacity:0;transform:translateX(calc(-3rem*var(--sb-inline,1)))',
  'slide-end': 'opacity:0;transform:translateX(calc(3rem*var(--sb-inline,1)))',
  zoom: 'opacity:0;transform:scale(0.9)',
  blur: 'opacity:0;filter:blur(12px)',
};

/**
 * Entering plays as the page loads, without a script. What is out of sight by then waits, once a
 * script has marked it (`WAITING_ATTRIBUTE`), and enters when it is scrolled to: whatever fails,
 * nothing stays invisible. `backwards` leaves nothing behind that would hold a fixed element.
 */
function animationCss(selector: string, { name, duration, delay }: EntranceAnimation): string {
  const ms = duration ?? ANIMATION_LIMITS.duration.default;
  const wait = delay ?? ANIMATION_LIMITS.delay.default;
  return (
    `@keyframes sb-enter-${name}{from{${FROM[name]}}}` +
    inQuery(
      '(prefers-reduced-motion:no-preference)',
      `[dir="rtl"] :is(${selector}){--sb-inline:-1}` +
        `${selector}{animation:sb-enter-${name} ${String(ms)}ms cubic-bezier(.2,.7,.2,1) ` +
        `${String(wait)}ms backwards}` +
        `:is(${selector})[${WAITING_ATTRIBUTE}]{animation:none;opacity:0}`,
    )
  );
}

/** All the CSS of an element's style. */
export function elementCss(element: StyledElement, style: InstanceStyle): string {
  const { parts = {}, animation, css } = style;
  const transition = style.transition ?? ANIMATION_LIMITS.transition.default;
  const own = elementSelector(element);
  return [
    // The parts first: what is set on the element itself is more specific to it, not to them.
    ...Object.entries(parts).map(([part, set]) =>
      setCss(selectorsOf(element, part), set, transition),
    ),
    setCss(selectorsOf(element, null), style, transition),
    animation === undefined ? '' : animationCss(own, animation),
    css === undefined || css.trim() === '' ? '' : `${own}{${css}}`,
  ].join('');
}

/** An address as a CSS string: nothing in it can end the string, the rule or the element. */
function cssString(value: string): string {
  return `"${value.replaceAll(
    /["\\<>\u0000-\u001f\u007f]/g, // eslint-disable-line no-control-regex -- see above
    (character) => `\\${character.charCodeAt(0).toString(16)} `,
  )}"`;
}

/** Wide enough for a background across a desktop screen, and across a phone's. */
const BACKGROUND_WIDTHS = Object.freeze({ wide: 1_600, narrow: 800 });

function addressOf({ sizes, url }: StorefrontImage, width: number): string {
  return sizes.find((size) => size.width >= width)?.url ?? sizes.at(-1)?.url ?? url;
}

/**
 * The custom properties that `elementCss` reads: the stack of each font and the address of each
 * picture. Apart from the rules, so that the editor can write the rules without knowing them.
 */
export function styleDefinitions(
  fonts: ReadonlyMap<string, string>,
  images: Iterable<StorefrontImage>,
): string {
  const pictures = [...images];
  const urls = (width: number) =>
    pictures.map(
      (image) => `${imageVariable(image.id)}:url(${cssString(addressOf(image, width))})`,
    );
  const stacks = [...fonts].map(([id, stack]) => `${fontVariable(id)}:${stack}`);
  const all = [...stacks, ...urls(BACKGROUND_WIDTHS.wide)];
  if (all.length === 0) return '';
  const narrow = urls(BACKGROUND_WIDTHS.narrow);
  return (
    `:root{${all.join(';')}}` +
    (narrow.length === 0 ? '' : inQuery(QUERIES.mobile, `:root{${narrow.join(';')}}`))
  );
}
