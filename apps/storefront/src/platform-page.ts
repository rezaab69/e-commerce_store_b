// The platform's own pages (storefront §6 steps 1 and 2; P3.4.5): a host without a store, a store
// that is suspended, closed or not ready, and an API that did not answer. The proxy answers them
// itself, because only a response it makes can carry their status codes (404, 410, 503); a page
// of the app always answers 200 unless it is not found. They read no cookie, are the same for
// every visitor, and are kept out of search engines.
import { supportedLocale, textDirection } from '@sb/i18n';

import { translatorFor } from './i18n.ts';
import { PLATFORM_PAGE_STATUS, type PlatformPage } from './stores/routing.ts';

const MESSAGE_KEYS = {
  'not-found': 'storefront.storeNotFound',
  suspended: 'storefront.storeSuspended',
  closed: 'storefront.storeClosed',
  'not-ready': 'storefront.storeNotReady',
  unreachable: 'storefront.storeUnreachable',
} as const satisfies Record<PlatformPage, string>;

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ESCAPES[character] ?? character);
}

// System fonts and logical properties only; the colors meet 4.5:1 in both schemes.
const STYLE = `
:root { color-scheme: light dark; font-family: system-ui, sans-serif; line-height: 1.5; }
body { margin: 0; background: Canvas; color: CanvasText; }
main { box-sizing: border-box; min-block-size: 100dvh; max-inline-size: 36rem; margin-inline: auto;
  padding: 1.5rem; display: flex; flex-direction: column; justify-content: center; gap: 0.75rem; }
h1 { margin: 0; font-size: 1.5rem; font-weight: 600; }
p { margin: 0; }
`;

export interface PlatformPageResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** The page as a complete response; `locale` is the store's language, `null` for the platform's. */
export function platformPage(page: PlatformPage, locale: string | null): PlatformPageResponse {
  const t = translatorFor(locale);
  const lang = supportedLocale(locale);
  const title = escapeHtml(t(`${MESSAGE_KEYS[page]}.title`));
  const description = escapeHtml(t(`${MESSAGE_KEYS[page]}.description`));
  const body = `<!doctype html>
<html lang="${lang}" dir="${textDirection(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>${title}</h1>
<p>${description}</p>
</main>
</body>
</html>
`;
  return {
    status: PLATFORM_PAGE_STATUS[page],
    headers: {
      'content-type': 'text/html; charset=utf-8',
      // The answer changes with the store's state; caching at the edge is P3-WP9's to decide.
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
      'content-security-policy':
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    },
    body,
  };
}
