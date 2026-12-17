// The curated font catalog (storefront §14 Performance; P3.8.5): the only fonts a theme's `font`
// setting may name. Each is self-hosted by the storefront, split by script into subsets the browser
// downloads only for the characters a page shows; the two system stacks download nothing. A theme
// stores a font's identifier, and the storefront turns it into a CSS font stack.

/** The scripts a font can draw, in the order the admin lists them. */
export const FONT_SCRIPTS = ['latin', 'cyrillic', 'greek', 'arabic', 'hebrew'] as const;
export type FontScript = (typeof FONT_SCRIPTS)[number];

export type FontCategory = 'sans-serif' | 'serif';

export interface CatalogFont {
  readonly id: string;
  /** The family's own name, shown as it is in every language. */
  readonly name: string;
  readonly category: FontCategory;
  /** The scripts it draws; a system stack draws every script the device has fonts for. */
  readonly scripts: readonly FontScript[];
  /** Whether it is the device's own fonts, which are never downloaded. */
  readonly system: boolean;
}

const ALL_SCRIPTS = FONT_SCRIPTS;

export const FONT_CATALOG = [
  {
    id: 'system-sans',
    name: 'System sans-serif',
    category: 'sans-serif',
    scripts: ALL_SCRIPTS,
    system: true,
  },
  {
    id: 'system-serif',
    name: 'System serif',
    category: 'serif',
    scripts: ALL_SCRIPTS,
    system: true,
  },
  { id: 'dm-sans', name: 'DM Sans', category: 'sans-serif', scripts: ['latin'], system: false },
  {
    id: 'inter',
    name: 'Inter',
    category: 'sans-serif',
    scripts: ['latin', 'cyrillic', 'greek'],
    system: false,
  },
  {
    id: 'manrope',
    name: 'Manrope',
    category: 'sans-serif',
    scripts: ['latin', 'cyrillic', 'greek'],
    system: false,
  },
  {
    id: 'rubik',
    name: 'Rubik',
    category: 'sans-serif',
    scripts: ['latin', 'cyrillic', 'arabic', 'hebrew'],
    system: false,
  },
  {
    id: 'vazirmatn',
    name: 'Vazirmatn',
    category: 'sans-serif',
    scripts: ['latin', 'arabic'],
    system: false,
  },
  { id: 'work-sans', name: 'Work Sans', category: 'sans-serif', scripts: ['latin'], system: false },
  {
    id: 'frank-ruhl-libre',
    name: 'Frank Ruhl Libre',
    category: 'serif',
    scripts: ['latin', 'hebrew'],
    system: false,
  },
  { id: 'fraunces', name: 'Fraunces', category: 'serif', scripts: ['latin'], system: false },
  { id: 'lora', name: 'Lora', category: 'serif', scripts: ['latin', 'cyrillic'], system: false },
  {
    id: 'noto-naskh-arabic',
    name: 'Noto Naskh Arabic',
    category: 'serif',
    scripts: ['latin', 'arabic'],
    system: false,
  },
  {
    id: 'playfair-display',
    name: 'Playfair Display',
    category: 'serif',
    scripts: ['latin', 'cyrillic'],
    system: false,
  },
  {
    id: 'source-serif-4',
    name: 'Source Serif 4',
    category: 'serif',
    scripts: ['latin', 'cyrillic', 'greek'],
    system: false,
  },
] as const satisfies readonly CatalogFont[];

export type FontId = (typeof FONT_CATALOG)[number]['id'];

export const FONT_IDS: readonly FontId[] = FONT_CATALOG.map(({ id }) => id);

export function isFontId(value: unknown): value is FontId {
  return typeof value === 'string' && (FONT_IDS as readonly string[]).includes(value);
}

export function catalogFont(id: FontId): CatalogFont {
  const font = FONT_CATALOG.find((entry) => entry.id === id);
  if (font === undefined) throw new Error(`Font ${id} is not in the catalog`);
  return font;
}
