// Setting types (storefront §4): the builders a theme declares its settings with. A builder returns
// a plain, serializable descriptor, so a theme's manifest is data that the API can validate
// documents against without loading theme code; the value a component receives is carried as a
// type only (`~resolved`), so settings infer their TypeScript types from the declaration.
import type { RichTextHtml, StorefrontImage } from './data/types.ts';
import { CUSTOM_CSS_MAX_LENGTH } from './document/custom-css.ts';

/** Where a setting is offered: text alignment along the inline axis. */
export const ALIGNMENTS = ['start', 'center', 'end'] as const;
export type Alignment = (typeof ALIGNMENTS)[number];

/** The spacing scale a `spacing` setting picks from; the theme maps each token to a length. */
export const SPACING_SCALE = ['none', 'xs', 'sm', 'md', 'lg', 'xl', '2xl'] as const;
export type Spacing = (typeof SPACING_SCALE)[number];

/** The hosts a `video_url` setting accepts, always over `https`. */
export const VIDEO_HOSTS = [
  'www.youtube.com',
  'youtube.com',
  'youtu.be',
  'vimeo.com',
  'player.vimeo.com',
] as const;

/** The resources a setting can reference by identifier (storefront §5, rule 3). */
export type ResourceKind = 'product' | 'collection' | 'page' | 'blog' | 'menu';

/** Links to a fixed page of the store, which need no identifier. */
export const FIXED_LINKS = ['home', 'search', 'collections'] as const;

/** The resources a link can point to. */
export const LINKED_RESOURCES = ['product', 'collection', 'page', 'blog'] as const;
export type LinkedResource = (typeof LINKED_RESOURCES)[number];

/** A stored image: a media file of the store's library, with its alt text and focal point. */
export interface ImageValue {
  readonly mediaId: string;
  /** Overrides the media file's own alt text. */
  readonly alt?: string;
  /** Fractions of the width and height, from 0 to 1. */
  readonly focalPoint?: { readonly x: number; readonly y: number };
}

/** A stored link: an address, a fixed page, or a resource by identifier. */
export type LinkValue =
  | { readonly type: 'url'; readonly url: string }
  | { readonly type: (typeof FIXED_LINKS)[number] }
  | { readonly type: LinkedResource; readonly id: string };

/** A link as a component receives it: where it goes, resolved by the runtime. */
export interface ResolvedLink {
  readonly href: string;
}

/** Shows a setting in the editor only while a sibling setting has a value. */
export interface VisibleIf {
  readonly setting: string;
  readonly equals: string | number | boolean;
}

interface BaseDescriptor {
  /** A translation key of the theme's editor catalog, or text. */
  readonly label: string;
  readonly info?: string;
  /** Groups settings in the editor's form, such as `colors` or `typography`. */
  readonly group?: string;
  readonly visibleIf?: VisibleIf;
}

export type TextKind = 'text' | 'textarea' | 'richtext' | 'html' | 'css';

export interface TextDescriptor extends BaseDescriptor {
  readonly kind: TextKind;
  readonly maxLength: number;
  readonly default?: string;
}

export interface NumberDescriptor extends BaseDescriptor {
  readonly kind: 'number';
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly default?: number;
}

export interface RangeDescriptor extends BaseDescriptor {
  readonly kind: 'range';
  readonly min: number;
  readonly max: number;
  readonly step: number;
  /** A unit shown beside the value, such as `px` or `%`. */
  readonly unit?: string;
  readonly default: number;
}

export interface CheckboxDescriptor extends BaseDescriptor {
  readonly kind: 'checkbox';
  readonly default: boolean;
}

export interface ChoiceOption {
  readonly value: string;
  readonly label: string;
}

export interface ChoiceDescriptor extends BaseDescriptor {
  readonly kind: 'select' | 'segmented';
  readonly options: readonly ChoiceOption[];
  readonly default: string;
}

export interface TokenDescriptor extends BaseDescriptor {
  /** A color (`#rrggbb` or `#rrggbbaa`), a color scheme of the theme, or a curated font. */
  readonly kind: 'color' | 'color_scheme' | 'font';
  readonly default?: string;
  /**
   * For a color: the color settings beside it that it is read on. The editor warns when a pair is
   * below WCAG AA (4.5 to 1).
   */
  readonly contrastWith?: readonly string[];
}

/** A date and time as an instant, `2026-12-31T23:00:00.000Z`: the end of a countdown, say. */
export interface DateTimeDescriptor extends BaseDescriptor {
  readonly kind: 'date_time';
}

export interface AlignmentDescriptor extends BaseDescriptor {
  readonly kind: 'alignment';
  readonly default: Alignment;
}

export interface SpacingDescriptor extends BaseDescriptor {
  readonly kind: 'spacing';
  readonly default: Spacing;
}

export interface ImageDescriptor extends BaseDescriptor {
  readonly kind: 'image';
}

export interface VideoDescriptor extends BaseDescriptor {
  readonly kind: 'video_url';
}

export interface LinkDescriptor extends BaseDescriptor {
  readonly kind: 'link';
}

/** A block that an app of the store offers (ADR-030), as `<app id>/<handle>`. */
export interface AppBlockDescriptor extends BaseDescriptor {
  readonly kind: 'app_block';
}

export interface ResourceDescriptor extends BaseDescriptor {
  readonly kind: ResourceKind;
}

export interface ResourceListDescriptor extends BaseDescriptor {
  readonly kind: 'product_list' | 'collection_list';
  /** At most this many identifiers. */
  readonly max: number;
}

/** What a setting is: its kind, its constraints and its default. Plain data. */
export type SettingDescriptor =
  | TextDescriptor
  | NumberDescriptor
  | RangeDescriptor
  | CheckboxDescriptor
  | ChoiceDescriptor
  | TokenDescriptor
  | DateTimeDescriptor
  | AlignmentDescriptor
  | SpacingDescriptor
  | ImageDescriptor
  | VideoDescriptor
  | LinkDescriptor
  | AppBlockDescriptor
  | ResourceDescriptor
  | ResourceListDescriptor;

export type SettingKind = SettingDescriptor['kind'];

/**
 * A setting declared with a builder: its descriptor, and as a type only, the value a component
 * receives for it (`R`).
 */
export type Setting<D extends SettingDescriptor = SettingDescriptor, R = unknown> = D & {
  readonly '~resolved'?: R;
};

/** A section's, block's or theme's settings, by key. */
export type SettingsSchema = Readonly<Record<string, Setting>>;

/** The value a component receives for one setting. */
export type ResolvedSetting<S> = S extends { readonly '~resolved'?: infer R } ? R : never;

/** The values a component receives for a schema: defaults applied, references resolved. */
export type ResolvedSettings<S extends SettingsSchema> = {
  readonly [K in keyof S]: ResolvedSetting<S[K]>;
};

/** What a template document may store for one setting. */
export type StoredSetting<S> = S extends { readonly kind: infer K }
  ? K extends
      | TextKind
      | 'date_time'
      | 'color'
      | 'color_scheme'
      | 'font'
      | 'video_url'
      | 'app_block'
      | ResourceKind
    ? string
    : K extends 'number' | 'range'
      ? number
      : K extends 'checkbox'
        ? boolean
        : K extends 'select' | 'segmented' | 'alignment' | 'spacing'
          ? ResolvedSetting<S>
          : K extends 'image'
            ? ImageValue
            : K extends 'link'
              ? LinkValue
              : K extends 'product_list' | 'collection_list'
                ? readonly string[]
                : never
  : never;

/** Overrides of a schema's defaults, as presets and documents store them. */
export type StoredSettings<S extends SettingsSchema> = {
  readonly [K in keyof S]?: StoredSetting<S[K]>;
};

/** The default maximum length of each kind of text, in characters. */
export const TEXT_MAX_LENGTHS: Readonly<Record<TextKind, number>> = {
  text: 500,
  textarea: 5_000,
  richtext: 20_000,
  html: 50_000,
  css: CUSTOM_CSS_MAX_LENGTH,
};

/** The most identifiers a list setting may hold unless it declares fewer. */
export const RESOURCE_LIST_MAX = 50;

type Base = BaseDescriptor;
type TextOptions = Base & { readonly maxLength?: number };
interface WithDefault<T> {
  readonly default: T;
}

type OptionInput = string | ChoiceOption;
type OptionValue<O> = O extends string ? O : O extends { readonly value: infer V } ? V : never;
type Options = readonly [OptionInput, ...OptionInput[]];

function textBuilder(kind: TextKind) {
  function build(options: TextOptions & WithDefault<string>): Setting<TextDescriptor, string>;
  function build(options: TextOptions): Setting<TextDescriptor, string | null>;
  function build(options: TextOptions & { readonly default?: string }): Setting<TextDescriptor> {
    return Object.freeze({
      kind,
      ...options,
      maxLength: options.maxLength ?? TEXT_MAX_LENGTHS[kind],
    });
  }
  return build;
}

const richtextOf = textBuilder('richtext');

// A component receives a `richtext` value as `RichTextHtml`: the API sanitizes it when a document
// or the theme settings are written (P3-WP2), so `RichText` may render it.
function richtext(
  options: TextOptions & WithDefault<string>,
): Setting<TextDescriptor, RichTextHtml>;
function richtext(options: TextOptions): Setting<TextDescriptor, RichTextHtml | null>;
function richtext(options: TextOptions & { readonly default?: string }): Setting<TextDescriptor> {
  return richtextOf(options);
}

type ColorOptions = Base & Pick<TokenDescriptor, 'contrastWith'>;

function color(options: ColorOptions & WithDefault<string>): Setting<TokenDescriptor, string>;
function color(options: ColorOptions): Setting<TokenDescriptor, string | null>;
function color(options: ColorOptions & { readonly default?: string }): Setting<TokenDescriptor> {
  return Object.freeze({ kind: 'color' as const, ...options });
}

function tokenBuilder(kind: Exclude<TokenDescriptor['kind'], 'color'>) {
  function build(options: Base & WithDefault<string>): Setting<TokenDescriptor, string>;
  function build(options: Base): Setting<TokenDescriptor, string | null>;
  function build(options: Base & { readonly default?: string }): Setting<TokenDescriptor> {
    return Object.freeze({ kind, ...options });
  }
  return build;
}

function choiceBuilder(kind: ChoiceDescriptor['kind']) {
  return <const O extends Options>(
    options: Base & { readonly options: O; readonly default?: OptionValue<O[number]> },
  ): Setting<ChoiceDescriptor, OptionValue<O[number]>> => {
    const choices = options.options.map((option) =>
      typeof option === 'string' ? { value: option, label: option } : option,
    );
    return Object.freeze({
      kind,
      ...options,
      options: Object.freeze(choices),
      // A choice always has a value: the first option unless another is the default.
      default: options.default ?? choices[0]?.value ?? '',
    });
  };
}

function resourceBuilder(kind: ResourceKind) {
  return (options: Base): Setting<ResourceDescriptor, string | null> =>
    Object.freeze({ kind, ...options });
}

function resourceListBuilder(kind: ResourceListDescriptor['kind']) {
  return (
    options: Base & { readonly max?: number },
  ): Setting<ResourceListDescriptor, readonly string[]> =>
    Object.freeze({ kind, ...options, max: options.max ?? RESOURCE_LIST_MAX });
}

function number(
  options: Omit<NumberDescriptor, 'kind'> & WithDefault<number>,
): Setting<NumberDescriptor, number>;
function number(options: Omit<NumberDescriptor, 'kind'>): Setting<NumberDescriptor, number | null>;
function number(options: Omit<NumberDescriptor, 'kind'>): Setting<NumberDescriptor> {
  return Object.freeze({ kind: 'number' as const, ...options });
}

function link(options: Base): Setting<LinkDescriptor, ResolvedLink | null> {
  return Object.freeze({ kind: 'link' as const, ...options });
}

/**
 * The setting builders (storefront §4). Each declares one setting; a section's `settings` object
 * of them types what its component receives:
 *
 * ```ts
 * settings: {
 *   heading: s.text({ label: 'Heading', default: 'Featured products' }), // string
 *   collection: s.collection({ label: 'Collection' }),                  // string | null
 *   count: s.range({ label: 'Products', min: 2, max: 12, step: 1, default: 4 }), // number
 * }
 * ```
 *
 * A setting without a default receives `null` until the merchant sets it; settings that always
 * hold a value (`checkbox`, `range`, choices, `alignment`, `spacing`, lists) have one.
 */
export const s = Object.freeze({
  text: textBuilder('text'),
  textarea: textBuilder('textarea'),
  /** Sanitized HTML from a restricted tag set, rendered with `RichText`. */
  richtext,
  /** Markup the runtime renders in a sandboxed frame (storefront §15); never in the page. */
  html: textBuilder('html'),
  /**
   * The store's own CSS (storefront §15), as the theme's global setting `customCss`: the runtime puts
   * it after the theme's styles; first-party pages never have it.
   */
  css: textBuilder('css'),
  number,
  range: (
    options: Base & {
      readonly min: number;
      readonly max: number;
      readonly step?: number;
      readonly unit?: string;
      readonly default: number;
    },
  ): Setting<RangeDescriptor, number> =>
    Object.freeze({ kind: 'range' as const, ...options, step: options.step ?? 1 }),
  checkbox: (
    options: Base & { readonly default?: boolean },
  ): Setting<CheckboxDescriptor, boolean> =>
    Object.freeze({ kind: 'checkbox' as const, ...options, default: options.default ?? false }),
  select: choiceBuilder('select'),
  segmented: choiceBuilder('segmented'),
  color,
  colorScheme: tokenBuilder('color_scheme'),
  font: tokenBuilder('font'),
  alignment: (
    options: Base & { readonly default?: Alignment },
  ): Setting<AlignmentDescriptor, Alignment> =>
    Object.freeze({ kind: 'alignment' as const, ...options, default: options.default ?? 'start' }),
  spacing: (options: Base & { readonly default?: Spacing }): Setting<SpacingDescriptor, Spacing> =>
    Object.freeze({ kind: 'spacing' as const, ...options, default: options.default ?? 'md' }),
  /** An image of the store's library; the component receives it resolved, or `null`. */
  image: (options: Base): Setting<ImageDescriptor, StorefrontImage | null> =>
    Object.freeze({ kind: 'image' as const, ...options }),
  videoUrl: (options: Base): Setting<VideoDescriptor, string | null> =>
    Object.freeze({ kind: 'video_url' as const, ...options }),
  /** A block of an app that the store has; show it with `AppBlock`. `null` until one is chosen. */
  appBlock: (options: Base): Setting<AppBlockDescriptor, string | null> =>
    Object.freeze({ kind: 'app_block' as const, ...options }),
  /** An instant, as ISO 8601 text; `null` until the merchant sets one. */
  dateTime: (options: Base): Setting<DateTimeDescriptor, string | null> =>
    Object.freeze({ kind: 'date_time' as const, ...options }),
  /** A link the merchant picks; the component receives where it goes, or `null`. */
  link,
  product: resourceBuilder('product'),
  collection: resourceBuilder('collection'),
  page: resourceBuilder('page'),
  blog: resourceBuilder('blog'),
  menu: resourceBuilder('menu'),
  productList: resourceListBuilder('product_list'),
  collectionList: resourceListBuilder('collection_list'),
});
