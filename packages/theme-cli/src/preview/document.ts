// The document around a previewed page: the theme's styles and settings in its head, as the
// storefront puts them, and a bar to change the language and the look.
import { textDirection } from '@sb/i18n';
import type { ThemeDefinition } from '@sb/theme-sdk';
import { presetSlug } from '@sb/theme-sdk/document';

/** The elements that the script in the browser looks for. */
export const PREVIEW_ROOT = 'sb-preview';
export const PREVIEW_DATA = 'sb-preview-data';

/** Fields of the bar, which the server keeps in cookies. */
export const LOCALE_FIELD = 'sb-locale';
export const STYLE_FIELD = 'sb-style';

const escaped = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** JSON that cannot end the `<script>` it is written in. */
const scriptJson = (value: unknown): string => JSON.stringify(value).replaceAll('<', '\\u003c');

const PAGES = [
  ['/', 'Home'],
  ['/collections', 'Collections'],
  ['/search?q=lamp', 'Search'],
  ['/cart', 'Cart'],
  ['/nowhere', '404'],
] as const;

export interface DocumentInput {
  readonly theme: ThemeDefinition;
  readonly locale: string;
  readonly style: string;
  readonly html: string;
  readonly page: unknown;
  readonly variables: Readonly<Record<string, string>>;
  /** The address of the script that takes over the page. */
  readonly script: string;
}

export function documentOf(input: DocumentInput): string {
  const { theme, locale, style, html, page, variables, script } = input;
  const options = (values: readonly string[], chosen: string) =>
    values
      .map(
        (value) =>
          `<option${value === chosen ? ' selected' : ''} value="${escaped(value)}">${escaped(value)}</option>`,
      )
      .join('');
  const styles = ['default', ...theme.manifest.stylePresets.map(({ name }) => presetSlug(name))];
  const properties = Object.entries(variables)
    .map(([name, value]) => `${name}:${value}`)
    .join(';');
  return `<!doctype html>
<html lang="${escaped(locale)}" dir="${textDirection(locale)}" style="${escaped(properties)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escaped(theme.name)} ${escaped(theme.version)}</title>
<style>${theme.styles.replaceAll('</', String.raw`<\/`)}</style>
</head>
<body>
<div id="${PREVIEW_ROOT}">${html}</div>
<form method="post" action="/@sb-theme/view" dir="ltr" lang="en" style="position:sticky;inset-block-end:0;z-index:99;display:flex;flex-wrap:wrap;gap:1rem;align-items:center;padding:.5rem 1rem;background:#111;color:#fff;font:14px system-ui">
${PAGES.map(([href, title]) => `<a style="color:#fff" href="${href}">${title}</a>`).join('')}
<label>Language <select name="${LOCALE_FIELD}">${options(Object.keys(theme.locales), locale)}</select></label>
<label>Style <select name="${STYLE_FIELD}">${options(styles, style)}</select></label>
<button>Show</button>
</form>
<script type="application/json" id="${PREVIEW_DATA}">${scriptJson(page)}</script>
<script type="module" src="${escaped(script)}"></script>
</body>
</html>`;
}
