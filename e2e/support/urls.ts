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
