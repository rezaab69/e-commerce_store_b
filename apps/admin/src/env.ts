// Settings of the admin app, and the only module here that reads them (engineering standards
// §4.2). Vite builds VITE_ variables into the bundle, so they are public and fixed per build;
// runtime configuration for deployed builds arrives with P0.8.3.
import { validateEnv } from '@sb/config/env';
import { z } from 'zod';

declare global {
  interface ImportMetaEnv {
    readonly VITE_API_BASE_URL?: string;
  }
}

const adminEnvSchema = z.object({
  /** Where the browser sends API requests: `/api` on this origin, or the API's own address. */
  VITE_API_BASE_URL: z
    .string()
    .regex(/^(\/[^/]|https?:\/\/)/, { error: 'must be a path such as /api or an http(s) URL' })
    .default('/api'),
});

export type AdminEnv = Readonly<z.output<typeof adminEnvSchema>>;

/**
 * @throws {EnvValidationError} at start-up when a setting is invalid; the app does not render.
 */
export const env: AdminEnv = validateEnv(adminEnvSchema, {
  VITE_API_BASE_URL: import.meta.env.VITE_API_BASE_URL,
});
