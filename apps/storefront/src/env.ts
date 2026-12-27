// Configuration of the storefront process, and the only module here that reads the environment
// (engineering standards §4.2). Next.js loads apps/storefront/.env into the environment; the
// shell takes precedence. Development and test have defaults; staging and production do not.
import { envInteger, type EnvSource, envUrl, validateEnv } from '@sb/config/env';
import { KEY_RING_PATTERN } from '@sb/contracts/signed-token';
import { TELEMETRY_ENV_SHAPE } from '@sb/telemetry';
import { z } from 'zod';

const APP_ENVIRONMENTS = ['development', 'test', 'staging', 'production'] as const;

const LOCAL_ENVIRONMENTS: ReadonlySet<string> = new Set(['development', 'test']);

const HOSTNAME =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

const storefrontEnvSchema = z.object({
  APP_ENV: z.enum(APP_ENVIRONMENTS).default('development'),
  /** Every store's default address is `<handle>.<STORES_DOMAIN>` (infrastructure §5). */
  STORES_DOMAIN: z.string().regex(HOSTNAME, { error: 'must be a lowercase domain name' }),
  /** Where the storefront server reaches the API, on the private network (infrastructure §4). */
  API_URL: envUrl({ protocols: ['http', 'https'] }),
  /**
   * The keys of the service tokens it signs its API requests with, shared with the API (security
   * §5.3): `<id>:<hex>`, newest first; the first signs.
   */
  STOREFRONT_SERVICE_KEYS: z.string().regex(KEY_RING_PATTERN, {
    error: 'must be <id>:<hexadecimal key of at least 32 bytes>, several separated by commas',
  }),
  /**
   * The Valkey every storefront instance shares, for the shared cache of Storefront API answers
   * (storefront §8; P3.9.1): the API's own, whose worker marks invalidated tags there.
   */
  VALKEY_URL: envUrl({ protocols: ['redis', 'rediss'] }),
  /** The admin's origin, the only one that may frame a preview (storefront §11; security §6). */
  ADMIN_URL: envUrl({ protocols: ['http', 'https'] }),
  /** The platform's own site, where the badge under a store's footer leads; without it, nowhere. */
  WEB_URL: envUrl({ protocols: ['http', 'https'] }).optional(),
  /**
   * How shoppers reach stores, for redirects and the absolute addresses pages give, as canonical
   * URLs: the scheme, and the port when it is not the scheme's own (P3.7.4). Behind the edge the
   * server listens on a port of its own, which no address may name.
   */
  STORES_SCHEME: z.enum(['http', 'https']).default('https'),
  STORES_PORT: z.coerce.number().int().min(1).max(65_535).optional(),
  /**
   * The share of page views whose Core Web Vitals shoppers' browsers send (P3.10.5; infrastructure
   * §8): from 0, none, to 1, every one.
   */
  WEB_VITALS_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0.1),
  /**
   * How many proxies in front of the storefront add to `X-Forwarded-For`, as the API's setting of
   * the same name. With one or more, the storefront names each shopper's address to the API, which
   * limits sign-ins by it (security §5.2); with none, only limits per email apply.
   */
  TRUST_PROXY_HOPS: envInteger({ min: 0, max: 5 }).default(0),
  // Telemetry export, error tracking and `RELEASE_COMMIT`.
  ...TELEMETRY_ENV_SHAPE,
});

export type StorefrontEnv = Readonly<z.output<typeof storefrontEnvSchema>>;

const LOCAL_DEFAULTS = Object.freeze({
  STORES_DOMAIN: 'stores.localhost',
  API_URL: 'http://127.0.0.1:4000',
  // The API's local default (apps/api/src/env.ts): a key for development only.
  STOREFRONT_SERVICE_KEYS: `local:${'00112233445566778899aabbccddeeff'.repeat(2)}`,
  ADMIN_URL: 'http://localhost:5173',
  // The API's local default (apps/api/src/env.ts).
  VALKEY_URL: 'redis://127.0.0.1:6379',
  STORES_SCHEME: 'http',
  STORES_PORT: '3000',
});

/** The origin of a store at `host`, as shoppers reach it. */
export function storeOrigin(host: string): string {
  const port = env.STORES_PORT === undefined ? '' : `:${String(env.STORES_PORT)}`;
  return `${env.STORES_SCHEME}://${host}${port}`;
}

/**
 * @throws {EnvValidationError} listing every missing or invalid variable; the server must stop.
 */
export function loadStorefrontEnv(source: EnvSource): StorefrontEnv {
  const given: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value !== undefined && value !== '') given[name] = value;
  }
  const local = LOCAL_ENVIRONMENTS.has(given.APP_ENV ?? 'development');
  return validateEnv(storefrontEnvSchema, local ? { ...LOCAL_DEFAULTS, ...given } : given);
}

export const env: StorefrontEnv = loadStorefrontEnv(process.env);

/**
 * Whether the theme playground answers (storefront §16): in development and test only, on the
 * stores domain itself (`http://stores.localhost:3000/playground/...`).
 */
export const PLAYGROUND_ENABLED: boolean = LOCAL_ENVIRONMENTS.has(env.APP_ENV);
