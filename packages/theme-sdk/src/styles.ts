// A theme's styles (storefront §3, §14): plain CSS that reads the custom properties the runtime
// makes of the global settings (`--sb-color-accent`, ...). A theme declares its own with
// `defineTheme({ styles })` and each section its rules with `defineSection({ styles })`; the
// runtime puts the theme's stylesheet in the document's head once, before any section streams in.

/**
 * Marks a template literal as CSS, so that formatters and editors treat it as such. It joins the
 * parts as written; interpolations are the theme's own constants, never data.
 */
export function css(
  strings: TemplateStringsArray,
  ...values: readonly (string | number)[]
): string {
  // Raw, as CSS escapes such as `\2014` are meant for the browser, not for JavaScript.
  return String.raw({ raw: strings.raw }, ...values);
}
