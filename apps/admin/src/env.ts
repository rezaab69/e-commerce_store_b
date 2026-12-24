// Settings of the admin app, and the only module here that reads them (engineering standards
// §4.2). All of them are public. One build serves every environment (P0.8.3): what `/config.js`
// says at run time, which the admin's image answers, wins over the VITE_ variables Vite built in.
import { type EnvSource, validateEnv } from '@sb/config/env';
import { z } from 'zod';

declare global {
  interface ImportMetaEnv {
    readonly VITE_API_BASE_URL?: string;
    readonly VITE_STORES_DOMAIN?: string;
    readonly VITE_STOREFRONT_URL?: string;
  }
  /** Set by `/config.js`, which index.html loads before the app. */
  var SB_ADMIN_CONFIG: Readonly<Record<string, string | undefined>> | undefined;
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
 * The settings of the environment over those of the build, by name. An empty one is not set.
 *
 * @throws {EnvValidationError} when a setting is invalid.
 */
export function readAdminEnv(build: EnvSource, runtime: EnvSource = {}): AdminEnv {
  const source: Record<string, string | undefined> = {};
  for (const name of Object.keys(adminEnvSchema.shape)) {
    source[name] = [runtime[name], build[name]].find(
      (value) => value !== undefined && value !== '',
    );
  }
  return validateEnv(adminEnvSchema, source);
}

/** Read at start-up: with an invalid setting the app does not render. */
export const env: AdminEnv = readAdminEnv(
  {
    VITE_API_BASE_URL: import.meta.env.VITE_API_BASE_URL,
    VITE_STORES_DOMAIN: import.meta.env.VITE_STORES_DOMAIN,
    VITE_STOREFRONT_URL: import.meta.env.VITE_STOREFRONT_URL,
  },
  globalThis.SB_ADMIN_CONFIG,
);

/** Where shoppers see the store whose primary domain is `domain`. */
export function storefrontUrl(domain: string): string {
  return env.VITE_STOREFRONT_URL.replace('{domain}', domain);
}
