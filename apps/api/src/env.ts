// Configuration of the API and worker processes, and the only module here that reads the process
// environment (engineering standards §4.2). Precedence: the shell, then apps/api/.env, then, in
// development and test only, the local defaults below, which match `pnpm infra:up`. Staging and
// production have no defaults for addresses and credentials: a missing one stops the process.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

import {
  type EnvSource,
  envHex,
  envInteger,
  envPort,
  envSecret,
  envUrl,
  validateEnv,
} from '@sb/config/env';
import { KEY_RING_PATTERN } from '@sb/contracts/signed-token';
import { TELEMETRY_ENV_SHAPE } from '@sb/telemetry';
import { z } from 'zod';

const APP_ENVIRONMENTS = ['development', 'test', 'staging', 'production'] as const;

type AppEnvironment = (typeof APP_ENVIRONMENTS)[number];

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

const HOSTNAME =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

/** A key ring as `@sb/contracts/signed-token` reads it. */
function envKeyRing() {
  return z.string().regex(KEY_RING_PATTERN, {
    error: 'must be <id>:<hexadecimal key of at least 32 bytes>, several separated by commas',
  });
}

const apiEnvSchema = z.object({
  APP_ENV: z.enum(APP_ENVIRONMENTS).default('development'),
  /** The address the HTTP server binds: `0.0.0.0` in a container, loopback on a laptop. */
  HOST: z.string().min(1),
  PORT: envPort().default(4000),
  /** The platform's own domain: the API is `api.<domain>`, error types `docs.<domain>/errors`. */
  PLATFORM_DOMAIN: z.string().regex(HOSTNAME, { error: 'must be a lowercase domain name' }),
  /** Connects as `sb_runtime`, the role that cannot bypass row-level security (data model §1.1). */
  DATABASE_URL: envUrl({ protocols: ['postgres', 'postgresql'] }),
  DATABASE_POOL_MAX: envInteger({ min: 1, max: 100 }).default(10),
  /** A query of the runtime role that takes longer is ended, before it takes every connection. */
  DATABASE_STATEMENT_TIMEOUT_MS: envInteger({ min: 1_000, max: 600_000 }).default(60_000),
  /**
   * Connects as `sb_system`, which bypasses row-level security, for the worker's system jobs such
   * as partition maintenance (data model §1.1). Only the worker needs it, and it refuses to start
   * without it; never give it to the API process.
   */
  SYSTEM_DATABASE_URL: envUrl({ protocols: ['postgres', 'postgresql'] }).optional(),
  VALKEY_URL: envUrl({ protocols: ['redis', 'rediss'] }),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  /** Jobs each worker process runs at once, per queue. */
  WORKER_CONCURRENCY: envInteger({ min: 1, max: 100 }).default(5),
  /** How long a stopping API keeps answering, failing readiness, before it closes. */
  SHUTDOWN_DELAY_MS: envInteger({ min: 0, max: 60_000 }).default(0),
  /** How long a stopping process may take to drain before it is forced to exit. */
  SHUTDOWN_TIMEOUT_MS: envInteger({ min: 1_000, max: 600_000 }).default(25_000),
  /**
   * Proxies in front of the API whose `X-Forwarded-For` is trusted, so that the client's IP is
   * known to the rate limits; 0 when clients connect directly.
   */
  TRUST_PROXY_HOPS: envInteger({ min: 0, max: 5 }).default(0),
  /** How long a cart lives after the shopper's last visit (CRT-001), in days. */
  CART_LIFETIME_DAYS: envInteger({ min: 1, max: 90 }).default(30),
  /** A separate registrable domain; each store's free address is `<handle>.<STORES_DOMAIN>`. */
  STORES_DOMAIN: z.string().regex(HOSTNAME, { error: 'must be a lowercase domain name' }),
  /**
   * What serves stores' own domains (P5-WP7): `edge`, the platform's own edge, which gets a
   * certificate for a hostname on its first visit; `local`, a stand-in that connects names under
   * `.localhost`, in development and test alone.
   */
  DOMAIN_PROVIDER: z.enum(['edge', 'local']).default('edge'),
  /** Where merchants' DNS records lead: a hostname of the edge; `STORES_DOMAIN` when not set. */
  DOMAINS_TARGET: z
    .string()
    .regex(HOSTNAME, { error: 'must be a lowercase domain name' })
    .optional(),
  /** Domains no merchant may connect, nor any name under them, separated by commas. */
  DOMAINS_BLOCKED: z
    .string()
    .transform((list) => list.split(',').map((domain) => domain.trim().toLowerCase()))
    .pipe(z.array(z.string().regex(HOSTNAME, { error: 'must be domain names' })))
    .optional(),
  /** The admin's origin, which account emails link to: `https://admin.<domain>`. */
  ADMIN_URL: envUrl({ protocols: ['http', 'https'] }),
  /**
   * The platform console's origin (P7-WP4), on a domain of its own, apart from the admin's. Without
   * it no browser can use the Platform API.
   */
  CONSOLE_URL: envUrl({ protocols: ['http', 'https'] }).optional(),
  /** The SMTP relay of the worker's emails, with credentials if it needs them. */
  SMTP_URL: envUrl({ protocols: ['smtp', 'smtps'] }),
  /** The `From` of every email, for example `StoreBuilder <no-reply@example.com>`. */
  EMAIL_FROM: z.string().min(3).max(200),
  /**
   * Where mail servers return email they could not deliver (the envelope's sender); the address of
   * `EMAIL_FROM` when not set. Set it with `BOUNCE_MAILBOX_URL`, the mailbox it arrives in.
   */
  BOUNCE_ADDRESS: z.email().optional(),
  /**
   * The mailbox of returned email and spam complaints, which the worker reads every five minutes
   * (P4.10.4): `imaps://user:password@host:993`, with `/Folder` when it is not the inbox. Without
   * it, only what a mail server refuses at once is known.
   */
  BOUNCE_MAILBOX_URL: envUrl({ protocols: ['imap', 'imaps'] }).optional(),
  /** Where shoppers reach a store, for the links in emails, with its hostname for `{domain}`. */
  STOREFRONT_URL: z
    .string()
    .regex(/^https?:\/\/\{domain\}(?::\d{1,5})?$/, {
      error: 'must be an address such as https://{domain} or http://{domain}:3000',
    })
    .default('https://{domain}'),
  /** S3-compatible object storage of the media originals (system architecture §12), as the processes reach it. */
  STORAGE_ENDPOINT: envUrl({ protocols: ['http', 'https'] }),
  /** Where browsers reach the storage, for pre-signed uploads; `STORAGE_ENDPOINT` when not set. */
  STORAGE_PUBLIC_ENDPOINT: envUrl({ protocols: ['http', 'https'] }).optional(),
  STORAGE_REGION: z.string().min(1).max(64).default('us-east-1'),
  /** The private media bucket. */
  STORAGE_BUCKET: z
    .string()
    .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, { error: 'must be a valid S3 bucket name' }),
  STORAGE_ACCESS_KEY_ID: z.string().min(1),
  STORAGE_SECRET_ACCESS_KEY: envSecret({ minLength: 16 }),
  /** Path-style addressing (`<endpoint>/<bucket>/<key>`); RustFS and some others need it. */
  STORAGE_FORCE_PATH_STYLE: z.stringbool().default(false),
  /** The image domain's public origin, imgproxy behind the CDN: `https://cdn.<STORES_DOMAIN>`. */
  IMGPROXY_URL: envUrl({ protocols: ['http', 'https'] }),
  /** imgproxy's `IMGPROXY_KEY` and `IMGPROXY_SALT`, which sign delivery URLs: hexadecimal. */
  IMGPROXY_KEY: envHex({ minBytes: 32 }),
  IMGPROXY_SALT: envHex({ minBytes: 32 }),
  /** Meilisearch (P2-WP5): its address, and the application key, never the master key. */
  MEILISEARCH_URL: envUrl({ protocols: ['http', 'https'] }),
  MEILISEARCH_API_KEY: envSecret({ minLength: 16 }),
  /**
   * Starts the names of the platform's indexes (`<prefix>_products`), so that environments or
   * test runs can share one Meilisearch: lowercase letters, digits and `_`.
   */
  SEARCH_INDEX_PREFIX: z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,31}$/, { error: 'must be lowercase letters, digits and _' })
    .default('sb'),
  /**
   * The most variants a product may have (CAT-002). The platform's setting, not a plan's: 100
   * unless configured, at most the contracts' ceiling of 1,000.
   */
  CATALOG_VARIANTS_MAX: envInteger({ min: 1, max: 1000 }).default(100),
  /**
   * Verify the storefront server's service tokens (P3-WP3; security §5.3): `<id>:<hex>`, the
   * signing key first, then those still accepted while a key is rotated. Shared with the
   * storefront, and with nobody else.
   */
  STOREFRONT_SERVICE_KEYS: envKeyRing(),
  /** Sign and verify preview tokens of draft themes (storefront §11); the API's alone. */
  PREVIEW_TOKEN_KEYS: envKeyRing(),
  /**
   * Wrap the data keys of the credentials merchants entrust to the platform, such as those of their
   * payment providers (security §8). The API and the worker share them. Whoever loses them loses the
   * credentials: every key stays in the ring while something is sealed with it.
   */
  CREDENTIAL_KEYS: envKeyRing(),
  /**
   * Another address for Zarinpal's sandbox: the stand-in of `pnpm test-bank`, for end-to-end tests
   * without the internet. In development and test alone.
   */
  ZARINPAL_SANDBOX_URL: envUrl({ protocols: ['http'] }).optional(),
  /** The same for the payments of Zibal's test account. */
  ZIBAL_TEST_URL: envUrl({ protocols: ['http'] }).optional(),
  /**
   * The platform's own merchant ID at Zarinpal, to which stores pay their plans (P7-WP2; ADR-025).
   * Without it nobody can pay, and no store is asked to.
   */
  BILLING_ZARINPAL_MERCHANT_ID: z.uuid().optional(),
  /** `test`: Zarinpal's sandbox, where no money moves. */
  BILLING_ZARINPAL_MODE: z.enum(['live', 'test']).default('live'),
  /** Who sells the plans, as invoices print it; the address with `|` between its lines. */
  BILLING_SELLER_NAME: z.string().min(1).max(200).default('StoreBuilder'),
  BILLING_SELLER_EMAIL: z.email().optional(),
  BILLING_SELLER_TAX_ID: z.string().max(100).default(''),
  BILLING_SELLER_ADDRESS: z.string().max(500).default(''),
  BILLING_SELLER_COUNTRY: z
    .string()
    .regex(/^[A-Z]{2}$/, { error: 'must be a country code such as IR' })
    .default('IR'),
  /** The tax on plans for buyers in the seller's country, in percent, such as `10`. */
  BILLING_TAX_PERCENT: z
    .string()
    .regex(/^\d{1,2}(\.\d{1,4})?$/, { error: 'must be a percentage such as 10 or 9.5' })
    .optional(),
  /**
   * An external identity provider merchants may sign in at (P7-WP5, IDN-010), any that speaks OpenID
   * Connect; off unless the first three are set. Its redirect address is
   * `<ADMIN_URL>/sign-in/external`.
   */
  OIDC_ISSUER: envUrl({ protocols: ['http', 'https'] }).optional(),
  OIDC_CLIENT_ID: z.string().min(1).max(200).optional(),
  OIDC_CLIENT_SECRET: envSecret({ minLength: 8 }).optional(),
  /** On the button: "Continue with …". */
  OIDC_NAME: z.string().min(1).max(50).default('single sign-on'),
  // Telemetry export, error tracking and `RELEASE_COMMIT` (reported by `GET /version`).
  ...TELEMETRY_ENV_SHAPE,
});

/**
 * What only a developer's machine may set: a payment is never settled, nor a domain verified, by a
 * stand-in elsewhere.
 */
const deployedEnvSchema = apiEnvSchema.extend({
  DOMAIN_PROVIDER: z
    .literal('edge', { error: 'may be another than edge in development and test only' })
    .default('edge'),
  ZARINPAL_SANDBOX_URL: z
    .undefined({ error: 'may be set in development and test only' })
    .optional(),
  ZIBAL_TEST_URL: z.undefined({ error: 'may be set in development and test only' }).optional(),
});

export type ApiEnv = Readonly<z.output<typeof apiEnvSchema>>;

/** Development and test defaults: the services of `pnpm infra:up` and their local credentials. */
export const LOCAL_DEFAULTS = Object.freeze({
  HOST: '127.0.0.1',
  PLATFORM_DOMAIN: 'storebuilder.localhost',
  DATABASE_URL: 'postgres://sb_runtime:sb-runtime-local-only@127.0.0.1:5432/storebuilder',
  SYSTEM_DATABASE_URL: 'postgres://sb_system:sb-system-local-only@127.0.0.1:5432/storebuilder',
  VALKEY_URL: 'redis://127.0.0.1:6379',
  ADMIN_URL: 'http://localhost:5173',
  CONSOLE_URL: 'http://localhost:5174',
  STORES_DOMAIN: 'stores.localhost',
  DOMAIN_PROVIDER: 'local',
  // Mailpit catches every email; its inbox is http://localhost:8025.
  SMTP_URL: 'smtp://127.0.0.1:1025',
  EMAIL_FROM: 'StoreBuilder <no-reply@storebuilder.localhost>',
  STOREFRONT_URL: 'http://{domain}:3000',
  // RustFS and imgproxy of `pnpm infra:up`, with the root .env.example's credentials and keys.
  STORAGE_ENDPOINT: 'http://127.0.0.1:9000',
  STORAGE_BUCKET: 'storebuilder-media',
  STORAGE_ACCESS_KEY_ID: 'storebuilder-local',
  STORAGE_SECRET_ACCESS_KEY: 'storebuilder-local-secret',
  STORAGE_FORCE_PATH_STYLE: 'true',
  IMGPROXY_URL: 'http://localhost:8080',
  IMGPROXY_KEY: '0123456789abcdef'.repeat(4), // gitleaks:allow -- the public development key
  IMGPROXY_SALT: 'fedcba9876543210'.repeat(4),
  STOREFRONT_SERVICE_KEYS: `local:${'00112233445566778899aabbccddeeff'.repeat(2)}`,
  PREVIEW_TOKEN_KEYS: `local:${'ffeeddccbbaa99887766554433221100'.repeat(2)}`,
  CREDENTIAL_KEYS: `local:${'0f1e2d3c4b5a69788796a5b4c3d2e1f0'.repeat(2)}`,
  // Meilisearch of `pnpm infra:up`: the application key the bootstrap derives from the root
  // .env.example's master key (HMAC-SHA256 of the key's fixed uid), the same on every machine.
  MEILISEARCH_URL: 'http://127.0.0.1:7700',
  MEILISEARCH_API_KEY: '25980c2790c2445a8c854300b472f9d41c9c0941d03384604ec4bc310164cb8b', // gitleaks:allow -- the public development key
});

const LOCAL_ENVIRONMENTS: ReadonlySet<string> = new Set<AppEnvironment>(['development', 'test']);

export interface LoadApiEnvOptions {
  /** A dotenv file; ignored when it does not exist. Defaults to apps/api/.env. */
  readonly envFile?: string;
  /** Defaults to the process environment. */
  readonly source?: EnvSource;
  /** Applied over every other source, for example by tests: `{ APP_ENV: 'test' }`. */
  readonly overrides?: EnvSource;
}

/**
 * The validated configuration of the process.
 *
 * @throws {EnvValidationError} listing every missing or invalid variable; the process must stop.
 */
export function loadApiEnv(options: LoadApiEnvOptions = {}): ApiEnv {
  const envFile = options.envFile ?? fileURLToPath(new URL('../.env', import.meta.url));
  const given = {
    ...withoutEmpty(readEnvFile(envFile)),
    ...withoutEmpty(options.source ?? process.env),
    ...withoutEmpty(options.overrides ?? {}),
  };
  const local = LOCAL_ENVIRONMENTS.has(given.APP_ENV ?? 'development');
  return validateEnv(
    local ? apiEnvSchema : deployedEnvSchema,
    local ? { ...LOCAL_DEFAULTS, ...given } : given,
  );
}

function readEnvFile(path: string): EnvSource {
  return existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {};
}

/** An empty value means unset (a `NAME=` line), so it must not hide the next source. */
function withoutEmpty(source: EnvSource): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value !== undefined && value !== '') result[name] = value;
  }
  return result;
}
