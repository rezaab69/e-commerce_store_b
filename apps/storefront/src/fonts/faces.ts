// The curated fonts on a store's pages (storefront §14 Performance; P3.8.5). A theme's `font`
// setting names a font of the catalog; the page gets its stack as a custom property, an
// `@font-face` rule per face with the subset's Unicode range, so the browser downloads only the
// subsets of the characters it shows, and a preload of the upright face of the store's own script.
// When the font does not draw that script, the catalog's font for it in the same category comes
// next in the stack: an Arabic store choosing Inter shows its Arabic in Vazirmatn.
import {
  catalogFont,
  type FontCategory,
  type FontId,
  type FontScript,
  isFontId,
} from '@sb/contracts';

import manifest from './faces.json' with { type: 'json' };

export interface FontFace {
  readonly subset: string;
  readonly style: 'normal' | 'italic';
  /** A range such as `100 900`: every face is variable along its weight axis. */
  readonly weight: string;
  readonly unicodeRange: string;
  /** Its name under `/fonts/`, after its content. */
  readonly file: string;
  /** The package file it is copied from. */
  readonly source: string;
}

export type FontFaces = Readonly<Record<string, readonly FontFace[]>>;

export const FONT_FACES: FontFaces = manifest as FontFaces;

/** Where the storefront serves the files, from its own origin. */
const FONTS_PATH = '/fonts';

const SYSTEM_STACKS: Readonly<Record<FontCategory, string>> = {
  'sans-serif': "system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', sans-serif",
  serif: "ui-serif, Georgia, Cambria, 'Times New Roman', Times, serif",
};

/** The catalog's font for a script the chosen font lacks, by category. */
const COMPANIONS: Readonly<Partial<Record<FontScript, Readonly<Record<FontCategory, FontId>>>>> = {
  arabic: { 'sans-serif': 'vazirmatn', serif: 'noto-naskh-arabic' },
  hebrew: { 'sans-serif': 'rubik', serif: 'frank-ruhl-libre' },
};

const SCRIPTS_BY_CODE: Readonly<Record<string, FontScript>> = {
  Latn: 'latin',
  Cyrl: 'cyrillic',
  Grek: 'greek',
  Arab: 'arabic',
  Hebr: 'hebrew',
};

/** The pseudo-locales' regions: their text is English, pseudo-localized in Latin letters. */
const PSEUDO_REGIONS: ReadonlySet<string> = new Set(['XA', 'XB']);

/** The script a locale is written in; Latin when it is none of the catalog's. */
export function scriptOf(locale: string): FontScript {
  try {
    const parsed = new Intl.Locale(locale);
    if (PSEUDO_REGIONS.has(parsed.region ?? '')) return 'latin';
    return SCRIPTS_BY_CODE[parsed.maximize().script ?? ''] ?? 'latin';
  } catch {
    return 'latin';
  }
}

/** The downloadable fonts a page shows a font with, for a store written in `script`. */
function downloadsOf(id: FontId, script: FontScript): FontId[] {
  const font = catalogFont(id);
  if (font.system) return [];
  const scripts: readonly FontScript[] = font.scripts;
  const companion = scripts.includes(script) ? undefined : COMPANIONS[script]?.[font.category];
  return companion === undefined ? [id] : [id, companion];
}

/** The CSS stack of a catalog font, or `null` for a value that is not one. */
export function fontStack(value: unknown, script: FontScript): string | null {
  if (!isFontId(value)) return null;
  const families = downloadsOf(value, script).map((id) => `"${id}"`);
  return [...families, SYSTEM_STACKS[catalogFont(value).category]].join(', ');
}

/** The downloadable fonts of the values given, each once, in order. */
export function fontsInUse(values: readonly unknown[], script: FontScript): FontId[] {
  const fonts = values.flatMap((value) => (isFontId(value) ? downloadsOf(value, script) : []));
  return [...new Set(fonts)];
}

/** The `@font-face` rules of the fonts given, every face of each. */
export function fontFaceCss(fonts: readonly FontId[]): string {
  return fonts
    .flatMap((id) =>
      (FONT_FACES[id] ?? []).map(
        (face) =>
          `@font-face{font-family:"${id}";font-style:${face.style};font-weight:${face.weight};` +
          `font-display:swap;src:url(${FONTS_PATH}/${face.file}) format("woff2");` +
          `unicode-range:${face.unicodeRange}}`,
      ),
    )
    .join('\n');
}

/**
 * The files to fetch before the browser finds them in the stylesheet: the upright face of the
 * store's script, of each font that draws it.
 */
export function fontPreloads(fonts: readonly FontId[], script: FontScript): string[] {
  return fonts.flatMap((id) => {
    const face = FONT_FACES[id]?.find(
      (candidate) => candidate.style === 'normal' && candidate.subset === script,
    );
    return face === undefined ? [] : [`${FONTS_PATH}/${face.file}`];
  });
}
