// The local addresses of infrastructure §3.
export const API_URL = 'http://127.0.0.1:4000';
export const ADMIN_URL = 'http://localhost:5173';
export const STOREFRONT_URL = 'http://127.0.0.1:3000';
/** Mailpit, which catches every email the worker sends locally. */
export const MAIL_URL = 'http://localhost:8025';

/** A store's default address: `<handle>.stores.localhost`, which browsers resolve locally. */
export function storeUrl(handle: string, path = '/'): string {
  return `http://${handle}.stores.localhost:3000${path}`;
}

/**
 * The theme playground (storefront §16): on the stores domain itself, in development and test.
 * `view` is empty for every section, or `templates/<key>` for one of the theme's templates.
 */
export function playgroundUrl({
  locale = 'en',
  style = 'default',
  view = '',
  empty = false,
} = {}): string {
  const path = `/playground/base/${locale}/${style}${view === '' ? '' : `/${view}`}`;
  return `http://stores.localhost:3000${path}${empty ? '?data=empty' : ''}`;
}

/** The templates of the reference theme a store's routes render (UX §8). */
export const THEME_TEMPLATES = [
  'index',
  'product',
  'collection',
  'list-collections',
  'search',
  'page',
  'policy',
  '404',
] as const;
