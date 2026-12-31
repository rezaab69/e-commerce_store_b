// The theme registry (storefront §3, §13; P3.4.3): the code of each theme the platform ships, by
// slug and major version, loaded the first time a store using it is rendered. A theme's minor and
// patch versions are additive, so the code of its latest version renders every instance of its
// major; another major needs its own entry (and the instance its migration).
import type { ThemeDefinition } from '@sb/theme-sdk';
import { fashionSample, type SampleStore } from '@sb/theme-sdk/runtime';

interface RegisteredTheme {
  readonly major: number;
  readonly load: () => Promise<ThemeDefinition>;
  /** Its default template documents, which the playground renders. */
  readonly templates: () => Promise<Readonly<Record<string, unknown>>>;
  /** The store its playground and its demo show, in a language; the SDK's lamp store without one. */
  readonly sample?: (locale: string) => SampleStore;
}

/** By slug, each major version the platform ships, the newest last (storefront §13). */
type ThemeRegistry = Readonly<Record<string, readonly RegisteredTheme[]>>;

const THEMES: ThemeRegistry = Object.freeze({
  base: [
    {
      major: 1,
      load: async () => (await import('@sb/theme-base')).theme,
      templates: async () => (await import('@sb/theme-base/package')).BASE_THEME.templates,
    },
  ],
  atelier: [
    {
      major: 1,
      load: async () => (await import('@sb/theme-atelier')).theme,
      templates: async () => (await import('@sb/theme-atelier/package')).ATELIER_THEME.templates,
    },
  ],
  bazaar: [
    {
      major: 1,
      load: async () => (await import('@sb/theme-bazaar')).theme,
      templates: async () => (await import('@sb/theme-bazaar/package')).BAZAAR_THEME.templates,
    },
  ],
  boutique: [
    {
      major: 1,
      load: async () => (await import('@sb/theme-boutique')).theme,
      templates: async () => (await import('@sb/theme-boutique/package')).BOUTIQUE_THEME.templates,
      sample: fashionSample,
    },
  ],
});

const majorsOf = (registry: ThemeRegistry, slug: string): readonly RegisteredTheme[] =>
  Object.hasOwn(registry, slug) ? (registry[slug] ?? []) : [];

/** The code of a store's theme; `null` when this storefront does not ship it. */
export async function loadTheme(
  reference: { readonly slug: string; readonly major: number },
  registry: ThemeRegistry = THEMES,
): Promise<ThemeDefinition | null> {
  const entry = majorsOf(registry, reference.slug).find(({ major }) => major === reference.major);
  return entry === undefined ? null : entry.load();
}

/** The newest major of a theme this storefront ships, by slug: its code and default templates. */
export function registeredTheme(
  slug: string,
  registry: ThemeRegistry = THEMES,
): RegisteredTheme | null {
  return majorsOf(registry, slug).at(-1) ?? null;
}
