// Settings of the admin app, and the only module here that reads them (engineering standards
// §4.2). Vite builds VITE_ variables into the bundle, so they are public and fixed per build;
// runtime configuration for deployed builds arrives with P0.8.3.
import { validateEnv } from '@sb/config/env';
import { z } from 'zod';

declare global {
  interface ImportMetaEnv {
    readonly VITE_API_BASE_URL?: string;
    readonly VITE_STORES_DOMAIN?: string;
    readonly VITE_STOREFRONT_URL?: string;
  }
}

const adminEnvSchema = z.object({
  /** Where the browser sends API requests: `/api` on this origin, or the API's own address. */
  VITE_API_BASE_URL: z
    .string()
    .regex(/^(\/[^/]|https?:\/\/)/, { error: 'must be a path such as /api or an http(s) URL' })
    .default('/api'),
  /** Where stores get their free address, `<handle>.<domain>`: the API's `STORES_DOMAIN`. */
  VITE_STORES_DOMAIN: z
    .string()
    .regex(/^[a-z0-9.-]+$/, { error: 'must be a domain such as stores.example.com' })
    .default('stores.localhost'),
  /**
   * A store's storefront, with `{domain}` for its primary domain: `http://{domain}:3000` in
   * development (`pnpm dev`), `https://{domain}` in a build.
   */
  VITE_STOREFRONT_URL: z
    .string()
    .regex(/^https?:\/\/\{domain\}(?::\d{1,5})?$/, {
      error: 'must be an address such as https://{domain} or http://{domain}:3000',
    })
    .default(import.meta.env.DEV ? 'http://{domain}:3000' : 'https://{domain}'),
});

export type AdminEnv = Readonly<z.output<typeof adminEnvSchema>>;

/**
 * @throws {EnvValidationError} at start-up when a setting is invalid; the app does not render.
 */
export const env: AdminEnv = validateEnv(adminEnvSchema, {
  VITE_API_BASE_URL: import.meta.env.VITE_API_BASE_URL,
  VITE_STORES_DOMAIN: import.meta.env.VITE_STORES_DOMAIN,
  VITE_STOREFRONT_URL: import.meta.env.VITE_STOREFRONT_URL,
});

/** Where shoppers see the store whose primary domain is `domain`. */
export function storefrontUrl(domain: string): string {
  return env.VITE_STOREFRONT_URL.replace('{domain}', domain);
}
