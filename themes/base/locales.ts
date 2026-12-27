// `@sb/theme-base/locales`: the base theme's text, which the themes that share its sections extend
// with their own (P5.8.2). Without React: a theme's package reads it too.
import en from './locales/en.json' with { type: 'json' };
import fa from './locales/fa.json' with { type: 'json' };

export { en as baseEnglish, fa as basePersian };

interface Tree {
  readonly [key: string]: string | Tree;
}

/** `base` with the messages of `own` added, and put in place of those of the same key. */
export function extendCatalog<A extends Tree, B extends Tree>(base: A, own: B): A & B {
  const merged: Record<string, string | Tree> = { ...base };
  for (const [key, value] of Object.entries(own)) {
    const existing = merged[key];
    merged[key] =
      typeof existing === 'object' && typeof value === 'object'
        ? extendCatalog(existing, value)
        : value;
  }
  // Verified boundary: every key of both is there, `own`'s first.
  return merged as A & B;
}
