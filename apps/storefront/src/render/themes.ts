// The theme registry (storefront §3, §13; P3.4.3): the code of each theme the platform ships, by
// slug and major version, loaded the first time a store using it is rendered. A theme's minor and
// patch versions are additive, so the code of its latest version renders every instance of its
// major; another major needs its own entry (and the instance its migration).
import type { ThemeDefinition } from '@sb/theme-sdk';

interface RegisteredTheme {
  readonly major: number;
  readonly load: () => Promise<ThemeDefinition>;
}

const THEMES: Readonly<Record<string, RegisteredTheme>> = Object.freeze({
  base: { major: 1, load: async () => (await import('@sb/theme-base')).theme },
});

/** The code of a store's theme; `null` when this storefront does not ship it. */
export async function loadTheme(
  reference: { readonly slug: string; readonly major: number },
  registry: Readonly<Record<string, RegisteredTheme>> = THEMES,
): Promise<ThemeDefinition | null> {
  const entry = Object.hasOwn(registry, reference.slug) ? registry[reference.slug] : undefined;
  if (entry?.major !== reference.major) return null;
  return entry.load();
}
