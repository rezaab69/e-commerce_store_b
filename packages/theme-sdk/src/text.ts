// Theme text (storefront §3, §14 Localization): a theme ships ICU message catalogs, one per
// language, in `locales/`. Its components never hard-code text: they call the translator the
// theme makes with `translator<typeof en>()`, which reads the request's render context, so keys
// are checked against the source catalog when the theme compiles. The runtime picks the catalog
// of the store's language, or the theme's default one.
import { renderContext } from './primitives/context.ts';

/** A message catalog: nested objects whose leaves are ICU messages. */
export interface MessageTree {
  readonly [key: string]: string | MessageTree;
}

/** The keys of a catalog's messages as dotted paths, such as `product.addToCart`. */
export type MessageKey<M> = {
  [K in keyof M & string]: M[K] extends string ? K : `${K}.${MessageKey<M[K]>}`;
}[keyof M & string];

/** The arguments of a message, such as `{ count: 2 }`. */
export type MessageValues = Readonly<Record<string, string | number>>;

/** Translates a key of the theme's catalogs into the store's language. */
export type Translate<M> = (key: MessageKey<M>, values?: MessageValues) => string;

/**
 * The theme's translator, typed by its source catalog: with `en` the theme's `locales/en.json`,
 * imported as JSON, `export const t = translator<typeof en>()`, then `t('product.addToCart')`
 * in a component.
 *
 * It may be called while a page renders on the server; client components receive text as props.
 */
export function translator<M extends MessageTree>(): Translate<M> {
  return (key, values) => renderContext().text(key, values);
}

/** Every message key of a catalog, as dotted paths, in the catalog's order. */
export function catalogKeys(tree: MessageTree, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string' ? [`${prefix}${key}`] : catalogKeys(value, `${prefix}${key}.`),
  );
}

const LANGUAGE = /^[a-z]{2,3}$/;

/**
 * The problems of a theme's catalogs: the default language must have one, languages are written
 * as lowercase codes, and every catalog has exactly the default catalog's keys.
 */
export function checkCatalogs(
  locales: Readonly<Record<string, MessageTree>>,
  defaultLocale: string,
): string[] {
  const problems: string[] = [];
  for (const language of Object.keys(locales)) {
    if (!LANGUAGE.test(language)) {
      problems.push(`locales.${language}: a lowercase language code such as en`);
    }
  }
  const source = locales[defaultLocale];
  if (source === undefined) return [...problems, `defaultLocale: ${defaultLocale} has no catalog`];
  if (problems.length > 0) return problems;
  const expected = new Set(catalogKeys(source));
  for (const [language, catalog] of Object.entries(locales)) {
    if (language === defaultLocale) continue;
    const keys = catalogKeys(catalog);
    const present = new Set(keys);
    for (const key of expected) {
      if (!present.has(key)) problems.push(`locales.${language}: ${key} is missing`);
    }
    for (const key of keys) {
      if (!expected.has(key)) {
        problems.push(`locales.${language}: ${key} is not in the ${defaultLocale} catalog`);
      }
    }
  }
  return problems;
}
