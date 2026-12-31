import { E2E_ENV } from './env.ts';

// The local addresses of infrastructure §3, unless the environment says otherwise (`env.ts`).
export const API_URL = E2E_ENV.apiUrl ?? 'http://127.0.0.1:4000';
export const ADMIN_URL = E2E_ENV.adminUrl ?? 'http://localhost:5173';
/** The platform's own staff (P7-WP4). */
export const CONSOLE_URL = E2E_ENV.consoleUrl ?? 'http://localhost:5174';
/** The platform's own site (P7-WP9). */
export const WEB_URL = E2E_ENV.webUrl ?? 'http://localhost:3001';
/** The storefront's port, on every store's host. */
export const STORES_PORT = E2E_ENV.storesPort ?? '3000';
export const STOREFRONT_URL = `http://127.0.0.1:${STORES_PORT}`;
/** The stand-in for Zarinpal's sandbox: `pnpm --filter @sb/api test-bank`. */
export const TEST_BANK_URL = 'http://127.0.0.1:4010';
/** Mailpit, which catches every email the worker sends locally. */
export const MAIL_URL = 'http://localhost:8025';

/** A store's default address: `<handle>.stores.localhost`, which browsers resolve locally. */
export function storeUrl(handle: string, path = '/'): string {
  return `http://${handle}.stores.localhost:${STORES_PORT}${path}`;
}

/**
 * The theme playground (storefront §16): on the stores domain itself, in development and test.
 * `view` is empty for every section, or `templates/<key>` for one of the theme's templates.
 */
export function playgroundUrl({
  theme = 'base',
  locale = 'en',
  style = 'default',
  view = '',
  empty = false,
} = {}): string {
  const path = `/playground/${theme}/${locale}/${style}${view === '' ? '' : `/${view}`}`;
  return `http://stores.localhost:${STORES_PORT}${path}${empty ? '?data=empty' : ''}`;
}

/** The platform's own themes, each with its looks (THM-001; P5.8.2). */
export const THEMES = [
  { slug: 'base', styles: ['default', 'midnight', 'sand', 'forest', 'studio'] },
  { slug: 'atelier', styles: ['default', 'ink', 'rose'] },
  { slug: 'bazaar', styles: ['default', 'fresh', 'night'] },
  { slug: 'boutique', styles: ['default', 'rosewood', 'sage', 'noir', 'riviera', 'jasmine'] },
] as const;

/** The templates of the reference theme a store's routes render (UX §8). */
export const THEME_TEMPLATES = [
  'index',
  'product',
  'collection',
  'list-collections',
  'search',
  'page',
  'policy',
  'cart',
  '404',
] as const;
