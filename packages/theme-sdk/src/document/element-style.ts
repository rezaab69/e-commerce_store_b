// The style of a section or block (ADR-031; storefront §5.1): what a merchant sets on one element
// beyond the theme's settings, for every screen, for tablets, for phones and under the pointer. It
// is part of the template document, belongs to the platform rather than to a theme, and so works
// with every theme. Only the properties listed here exist, each with a checked value, so a document
// cannot carry markup or a script into a page; the element's own CSS is checked like the store's.
import { isFontId } from '@sb/contracts';

import type { ImageValue } from '../settings.ts';
import { checkImage, type ValueProblem } from '../values.ts';
import { forbiddenCss } from './custom-css.ts';

/** The screens and the state a style is for, in the order they apply. */
export const STYLE_STATES = ['base', 'tablet', 'mobile', 'hover'] as const;
export type StyleState = (typeof STYLE_STATES)[number];

/** The widest screens of the narrower states, in CSS pixels: a tablet, a phone. */
export const STYLE_BREAKPOINTS = Object.freeze({ tablet: 1_023.98, mobile: 767.98 });

/** The parts of an element that every theme has; others are the settings the theme marks. */
export const STYLE_PARTS = ['@headings', '@text', '@buttons', '@images', '@cards'] as const;

type LengthUnit = 'px' | 'rem' | 'em' | '%' | 'vw' | 'vh';

export type StyleProperty =
  | {
      readonly kind: 'length';
      readonly units: readonly LengthUnit[];
      readonly min: number;
      readonly max: number;
    }
  | { readonly kind: 'number'; readonly min: number; readonly max: number; readonly step: number }
  | { readonly kind: 'choice'; readonly options: readonly string[] }
  | { readonly kind: 'flag' }
  | { readonly kind: 'color' }
  | { readonly kind: 'font' }
  | { readonly kind: 'image' }
  | { readonly kind: 'gradient' }
  | { readonly kind: 'shadow' };

export type StyleGroup =
  'layout' | 'spacing' | 'typography' | 'background' | 'border' | 'effects' | 'media';

const length = (
  min: number,
  max: number,
  units: readonly LengthUnit[] = ['px', 'rem', '%'],
): StyleProperty => ({ kind: 'length', min, max, units });
const number = (min: number, max: number, step = 1): StyleProperty => ({
  kind: 'number',
  min,
  max,
  step,
});
const choice = (...options: readonly string[]): StyleProperty => ({ kind: 'choice', options });
const color: StyleProperty = { kind: 'color' };

/** Every property, by the group the inspector shows it in. Sides are logical (NFR-I18N-02). */
const GROUPS = {
  layout: {
    hidden: { kind: 'flag' },
    width: length(0, 2_000, ['px', '%', 'rem', 'vw']),
    maxWidth: length(0, 2_000, ['px', '%', 'rem', 'vw']),
    height: length(0, 2_000, ['px', 'rem', 'vh']),
    minHeight: length(0, 2_000, ['px', 'rem', 'vh']),
    placement: choice('start', 'center', 'end'),
    offsetX: length(-1_000, 1_000, ['px', '%', 'rem']),
    offsetY: length(-1_000, 1_000, ['px', '%', 'rem']),
    columnSpan: number(1, 12),
    layer: number(0, 20),
    overflow: choice('visible', 'hidden'),
  },
  spacing: {
    paddingBlockStart: length(0, 500),
    paddingBlockEnd: length(0, 500),
    paddingInlineStart: length(0, 500),
    paddingInlineEnd: length(0, 500),
    marginBlockStart: length(-500, 500),
    marginBlockEnd: length(-500, 500),
    marginInlineStart: length(-500, 500),
    marginInlineEnd: length(-500, 500),
    gap: length(0, 300),
  },
  typography: {
    fontFamily: { kind: 'font' },
    fontSize: length(0.5, 300, ['px', 'rem', 'em', 'vw']),
    fontWeight: choice('300', '400', '500', '600', '700', '800'),
    fontStyle: choice('normal', 'italic'),
    lineHeight: number(0.8, 3, 0.05),
    letterSpacing: length(-10, 50, ['px', 'em']),
    textAlign: choice('start', 'center', 'end', 'justify'),
    textTransform: choice('none', 'uppercase', 'lowercase', 'capitalize'),
    textDecoration: choice('none', 'underline', 'line-through'),
    color,
  },
  background: {
    backgroundColor: color,
    backgroundGradient: { kind: 'gradient' },
    backgroundImage: { kind: 'image' },
    backgroundSize: choice('cover', 'contain', 'auto'),
    backgroundRepeat: choice('no-repeat', 'repeat', 'repeat-x', 'repeat-y'),
  },
  border: {
    borderWidth: length(0, 50, ['px']),
    borderSides: choice('all', 'top', 'bottom', 'start', 'end', 'block', 'inline'),
    borderStyle: choice('solid', 'dashed', 'dotted', 'double'),
    borderColor: color,
    borderRadius: length(0, 500, ['px', '%', 'rem']),
  },
  effects: {
    shadow: { kind: 'shadow' },
    opacity: number(0, 100),
    blur: number(0, 50),
    brightness: number(0, 200),
    contrast: number(0, 200),
    saturation: number(0, 200),
    backdropBlur: number(0, 50),
    rotation: number(-180, 180),
    scale: number(10, 200),
  },
  media: {
    aspectRatio: choice('auto', '1/1', '4/3', '3/4', '3/2', '2/3', '16/9', '9/16', '21/9'),
    objectFit: choice('cover', 'contain', 'fill'),
  },
} as const satisfies Readonly<Record<StyleGroup, Readonly<Record<string, StyleProperty>>>>;

export const STYLE_GROUPS: Readonly<Record<StyleGroup, Readonly<Record<string, StyleProperty>>>> =
  GROUPS;

export const STYLE_PROPERTIES: Readonly<Record<string, StyleProperty>> = Object.freeze(
  Object.assign({}, ...Object.values(GROUPS)) as Record<string, StyleProperty>,
);

/** `#rrggbb`, `#rrggbbaa`, or a color of the theme's settings, such as `theme:colorAccent`. */
const HEX_COLOR = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;
const THEME_COLOR = /^theme:([a-z][A-Za-z0-9]*)$/;
const LENGTH = /^(-?\d{1,4}(?:\.\d{1,3})?)(px|rem|em|%|vw|vh)$/;
const PART = /^[a-z][A-Za-z0-9]{0,63}$/;

/** The setting that a color of the theme names; `null` for a color of its own. */
export function themeColorOf(value: string): string | null {
  return THEME_COLOR.exec(value)?.[1] ?? null;
}

export const themeColor = (setting: string): string => `theme:${setting}`;

export interface Length {
  readonly size: number;
  readonly unit: string;
}

export function parseLength(value: unknown): Length | null {
  const [, size, unit] = typeof value === 'string' ? (LENGTH.exec(value) ?? []) : [];
  return size === undefined || unit === undefined ? null : { size: Number(size), unit };
}

export interface ShadowValue {
  readonly x: number;
  readonly y: number;
  readonly blur: number;
  readonly spread: number;
  readonly color: string;
  readonly inset?: boolean;
}

export interface GradientValue {
  readonly from: string;
  readonly to: string;
  /** In degrees, clockwise from upwards. */
  readonly angle: number;
}

/** The values of a state, by property; only what is set. */
export type StyleRules = Readonly<Record<string, unknown>>;

/** How an element, or a part of it, looks: rules by state. */
export type StyleSet = Readonly<Partial<Record<StyleState, StyleRules>>>;

export const ENTRANCES = [
  'fade',
  'rise',
  'fall',
  'slide-start',
  'slide-end',
  'zoom',
  'blur',
] as const;

export interface EntranceAnimation {
  readonly name: (typeof ENTRANCES)[number];
  /** In milliseconds. */
  readonly duration?: number;
  readonly delay?: number;
}

export const ANIMATION_LIMITS = Object.freeze({
  duration: { min: 100, max: 3_000, default: 600 },
  delay: { min: 0, max: 3_000, default: 0 },
  transition: { min: 0, max: 2_000, default: 200 },
});

/** What a section or block stores as its `style`. */
export interface InstanceStyle extends StyleSet {
  /** The same for parts of it, by `STYLE_PARTS` or the key of a setting that the theme marks. */
  readonly parts?: Readonly<Record<string, StyleSet>>;
  readonly animation?: EntranceAnimation;
  /** How long it takes to look as it does under the pointer, in milliseconds. */
  readonly transition?: number;
  /** CSS of its own; `&` stands for the element. */
  readonly css?: string;
}

/** The longest CSS of one element, and the most parts that have a style. */
export const ELEMENT_CSS_MAX_LENGTH = 5_000;
export const STYLE_PARTS_MAX = 30;

export interface StyleContext {
  /** The color settings of the theme, which `theme:` colors name. */
  readonly themeColors: readonly string[];
}

export interface StyleIssue {
  readonly path: readonly string[];
  readonly problem: ValueProblem;
}

function isMembers(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkNumber(value: unknown, min: number, max: number): ValueProblem | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return { code: 'invalid_type' };
  if (value < min) return { code: 'too_small', params: { minimum: min } };
  return value > max ? { code: 'too_big', params: { maximum: max } } : null;
}

function checkColor(value: unknown, { themeColors }: StyleContext): ValueProblem | null {
  if (typeof value !== 'string') return { code: 'invalid_type' };
  const setting = themeColorOf(value);
  if (setting !== null) return themeColors.includes(setting) ? null : { code: 'not_an_option' };
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- anchored, without repetition of varying length
  return HEX_COLOR.test(value) ? null : { code: 'invalid_format' };
}

/** Checks the members of a structured value; each has to be there unless its check is optional. */
function checkMembers(
  value: unknown,
  checks: Readonly<Record<string, (member: unknown) => ValueProblem | null>>,
): ValueProblem | null {
  if (!isMembers(value)) return { code: 'invalid_type' };
  const unknown = Object.keys(value).find((key) => !Object.hasOwn(checks, key));
  if (unknown !== undefined) return { code: 'unknown_key', path: [unknown] };
  for (const [key, check] of Object.entries(checks)) {
    const problem = check(value[key]);
    if (problem !== null) return { ...problem, path: [key] };
  }
  return null;
}

const optional =
  (check: (member: unknown) => ValueProblem | null) =>
  (member: unknown): ValueProblem | null =>
    member === undefined ? null : check(member);

const checkFlag = (value: unknown): ValueProblem | null =>
  typeof value === 'boolean' ? null : { code: 'invalid_type' };

/** The problem of a value of `property`, or `null` when it may be stored. */
export function checkStyleValue(
  property: StyleProperty,
  value: unknown,
  context: StyleContext,
): ValueProblem | null {
  switch (property.kind) {
    case 'length': {
      if (typeof value !== 'string') return { code: 'invalid_type' };
      const parsed = parseLength(value);
      if (parsed === null || !(property.units as readonly string[]).includes(parsed.unit)) {
        return { code: 'invalid_format' };
      }
      return checkNumber(parsed.size, property.min, property.max);
    }
    case 'number':
      return checkNumber(value, property.min, property.max);
    case 'choice':
      if (typeof value !== 'string') return { code: 'invalid_type' };
      return property.options.includes(value) ? null : { code: 'not_an_option' };
    case 'flag':
      return checkFlag(value);
    case 'color':
      return checkColor(value, context);
    case 'font':
      if (typeof value !== 'string') return { code: 'invalid_type' };
      return isFontId(value) ? null : { code: 'not_an_option' };
    case 'image':
      return checkImage(value);
    case 'gradient':
      return checkMembers(value, {
        from: (member) => checkColor(member, context),
        to: (member) => checkColor(member, context),
        angle: (member) => checkNumber(member, 0, 360),
      });
    case 'shadow':
      return checkMembers(value, {
        x: (member) => checkNumber(member, -200, 200),
        y: (member) => checkNumber(member, -200, 200),
        blur: (member) => checkNumber(member, 0, 300),
        spread: (member) => checkNumber(member, -100, 100),
        color: (member) => checkColor(member, context),
        inset: optional(checkFlag),
      });
  }
}

/**
 * Whether every brace and bracket of `css` is closed, in order, and none closes what it did not
 * open, so that it ends where the element's rule does. Text in quotes and comments does not count.
 */
export function isBalancedCss(css: string): boolean {
  const open: string[] = [];
  const closers: Readonly<Record<string, string>> = { '{': '}', '(': ')', '[': ']' };
  let index = 0;
  while (index < css.length) {
    const char = css.charAt(index);
    if (char === '\\') {
      index += 2;
      continue;
    }
    if (char === '/' && css.charAt(index + 1) === '*') {
      const end = css.indexOf('*/', index + 2);
      if (end === -1) return false;
      index = end + 2;
      continue;
    }
    if (char === '"' || char === "'") {
      index += 1;
      while (index < css.length && css.charAt(index) !== char) {
        // A line break ends a string that was not closed, and what follows is read as CSS again.
        if (/[\n\r\f]/.test(css.charAt(index))) return false;
        index += css.charAt(index) === '\\' ? 2 : 1;
      }
      if (index >= css.length) return false;
    } else if (Object.hasOwn(closers, char)) {
      open.push(closers[char] ?? '');
    } else if (char === '}' || char === ')' || char === ']') {
      if (open.pop() !== char) return false;
    }
    index += 1;
  }
  // A backslash at the very end would escape what the platform writes after it.
  return open.length === 0 && index === css.length;
}

export function checkElementCss(value: unknown): ValueProblem | null {
  if (typeof value !== 'string') return { code: 'invalid_type' };
  if (value.length > ELEMENT_CSS_MAX_LENGTH) {
    return { code: 'too_long', params: { maximum: ELEMENT_CSS_MAX_LENGTH } };
  }
  const construct = forbiddenCss(value);
  if (construct !== null) return { code: 'css_not_allowed', params: { construct } };
  return isBalancedCss(value) ? null : { code: 'invalid_format' };
}

function rulesIssues(
  rules: unknown,
  path: readonly string[],
  context: StyleContext,
): readonly StyleIssue[] {
  if (!isMembers(rules)) return [{ path, problem: { code: 'invalid_type' } }];
  return Object.entries(rules).flatMap(([key, value]): StyleIssue[] => {
    const property = Object.hasOwn(STYLE_PROPERTIES, key) ? STYLE_PROPERTIES[key] : undefined;
    const problem: ValueProblem | null =
      property === undefined ? { code: 'unknown_key' } : checkStyleValue(property, value, context);
    if (problem === null) return [];
    return [{ path: [...path, key, ...(problem.path ?? []).map(String)], problem }];
  });
}

const isState = (key: string): key is StyleState =>
  (STYLE_STATES as readonly string[]).includes(key);

function partsIssues(parts: unknown, context: StyleContext): readonly StyleIssue[] {
  const path = ['parts'];
  if (!isMembers(parts)) return [{ path, problem: { code: 'invalid_type' } }];
  const names = Object.keys(parts);
  const issues: StyleIssue[] =
    names.length > STYLE_PARTS_MAX
      ? [{ path, problem: { code: 'too_many', params: { maximum: STYLE_PARTS_MAX } } }]
      : [];
  for (const name of names) {
    const at = [...path, name];
    const set = parts[name];
    if (!(STYLE_PARTS as readonly string[]).includes(name) && !PART.test(name)) {
      issues.push({ path: at, problem: { code: 'unknown_key' } });
    } else if (!isMembers(set)) {
      issues.push({ path: at, problem: { code: 'invalid_type' } });
    } else {
      for (const [state, rules] of Object.entries(set)) {
        issues.push(
          ...(isState(state)
            ? rulesIssues(rules, [...at, state], context)
            : [{ path: [...at, state], problem: { code: 'unknown_key' as const } }]),
        );
      }
    }
  }
  return issues;
}

/** Every problem of a stored `style`, each with its path within it. */
export function styleIssues(style: unknown, context: StyleContext): readonly StyleIssue[] {
  if (!isMembers(style)) return [{ path: [], problem: { code: 'invalid_type' } }];
  const { duration, delay, transition } = ANIMATION_LIMITS;
  return Object.entries(style).flatMap(([key, value]): readonly StyleIssue[] => {
    if (isState(key)) return rulesIssues(value, [key], context);
    let problem: ValueProblem | null;
    switch (key) {
      case 'parts':
        return partsIssues(value, context);
      case 'css':
        problem = checkElementCss(value);
        break;
      case 'transition':
        problem = checkNumber(value, transition.min, transition.max);
        break;
      case 'animation':
        problem = checkMembers(value, {
          name: (name) =>
            (ENTRANCES as readonly unknown[]).includes(name) ? null : { code: 'not_an_option' },
          duration: optional((ms) => checkNumber(ms, duration.min, duration.max)),
          delay: optional((ms) => checkNumber(ms, delay.min, delay.max)),
        });
        break;
      default:
        problem = { code: 'unknown_key' };
    }
    return problem === null ? [] : [{ path: [key, ...(problem.path ?? []).map(String)], problem }];
  });
}

function without(
  value: Readonly<Record<string, unknown>>,
  path: readonly string[],
): Readonly<Record<string, unknown>> {
  const [key, ...rest] = path;
  if (key === undefined || !Object.hasOwn(value, key)) return value;
  const member = value[key];
  if (rest.length > 0 && isMembers(member)) {
    const left = without(member, rest);
    if (Object.keys(left).length > 0) return { ...value, [key]: left };
  }
  return Object.fromEntries(Object.entries(value).filter(([it]) => it !== key));
}

/** How deep a path leads to a value that is dropped whole: `base.shadow`, `parts.@text.base.color`. */
const valueDepth = ([key]: readonly string[]): number =>
  key === 'parts' ? 4 : key !== undefined && isState(key) ? 2 : 1;

/**
 * What of a stored style can be shown: a value that is no longer valid, such as a color of a theme
 * that has it no more, is left out rather than failing the page. `null` when nothing is left.
 */
export function shownStyle(style: unknown, context: StyleContext): InstanceStyle | null {
  if (!isMembers(style)) return null;
  const shown = styleIssues(style, context).reduce(
    (kept, { path }) => without(kept, path.slice(0, valueDepth(path))),
    style,
  );
  return Object.keys(shown).length === 0 ? null : shown;
}

/** Every set of rules of a style with the part it is for; `null` for the element itself. */
function setsOf(style: InstanceStyle): (readonly [string | null, StyleSet])[] {
  return [[null, style], ...Object.entries(style.parts ?? {})];
}

function valuesOf(style: InstanceStyle, property: string): unknown[] {
  return setsOf(style).flatMap(([, set]) =>
    STYLE_STATES.flatMap((state) => {
      const value = set[state]?.[property];
      return value === undefined ? [] : [value];
    }),
  );
}

/** The fonts a style names, for the page to load. */
export function styleFonts(style: InstanceStyle): string[] {
  return valuesOf(style, 'fontFamily').filter((value) => typeof value === 'string');
}

/** The library images a style names, which the page looks up. */
export function styleImages(style: InstanceStyle): ImageValue[] {
  return valuesOf(style, 'backgroundImage').filter(
    (value) => checkImage(value) === null,
  ) as ImageValue[];
}

/** Whether a part is one the theme marks by its setting, which live pages mark only if one is styled. */
export function stylesMarkedParts(style: InstanceStyle): boolean {
  return Object.keys(style.parts ?? {}).some((part) => !part.startsWith('@'));
}
