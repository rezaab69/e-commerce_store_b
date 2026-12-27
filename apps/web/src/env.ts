// Configuration of the site's server, and the only module here that reads the environment
// (engineering standards §4.2).
import { envInteger, type EnvSource, envUrl, validateEnv } from '@sb/config/env';
import { z } from 'zod';

const APP_ENVIRONMENTS = ['development', 'test', 'staging', 'production'] as const;
const LOCAL_ENVIRONMENTS: ReadonlySet<string> = new Set(['development', 'test']);

const web = envUrl({ protocols: ['http', 'https'] });

const webEnvSchema = z.object({
  APP_ENV: z.enum(APP_ENVIRONMENTS).default('development'),
  /** This site's own origin, for canonical addresses. */
  WEB_URL: web,
  API_URL: web,
  /** Where people sign up and sign in. */
  ADMIN_URL: web,
  /** The stores domain itself, where the storefront shows the demos of themes. */
  DEMO_URL: web,
  SUPPORT_EMAIL: z.email().optional(),
  STATUS_URL: web.optional(),
  TRUST_PROXY_HOPS: envInteger({ min: 0, max: 5 }).default(0),
});

export type WebEnv = Readonly<z.output<typeof webEnvSchema>>;

const LOCAL_DEFAULTS = Object.freeze({
  WEB_URL: 'http://localhost:3001',
  API_URL: 'http://127.0.0.1:4000',
  ADMIN_URL: 'http://localhost:5173',
  DEMO_URL: 'http://stores.localhost:3000',
});

/**
 * @throws {EnvValidationError} listing every missing or invalid variable; the server must stop.
 */
export function loadWebEnv(source: EnvSource): WebEnv {
  const given: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value !== undefined && value !== '') given[name] = value;
  }
  const local = LOCAL_ENVIRONMENTS.has(given.APP_ENV ?? 'development');
  return validateEnv(webEnvSchema, local ? { ...LOCAL_DEFAULTS, ...given } : given);
}

let loaded: WebEnv | undefined;

/** Read when first asked for: the build renders nothing that depends on an environment. */
export function webEnv(): WebEnv {
  loaded ??= loadWebEnv(process.env);
  return loaded;
}
