// Injection tokens for the values the runtime provides that are not classes.

/** The validated `ApiEnv`. */
export const API_ENV = Symbol('API_ENV');
/** The process's pino `Logger`. */
export const LOGGER = Symbol('LOGGER');
/** The process's `ErrorReporter` from @sb/telemetry. */
export const ERROR_REPORTER = Symbol('ERROR_REPORTER');
/** A `Clock` from @sb/core. */
export const CLOCK = Symbol('CLOCK');
/** An `IdGenerator` from @sb/core. */
export const ID_GENERATOR = Symbol('ID_GENERATOR');
/** The runtime role's `Connection` from @sb/db: the Drizzle database and its pool. */
export const DATABASE_CONNECTION = Symbol('DATABASE_CONNECTION');
/** The `RuntimeDatabase` (Drizzle) of the runtime role. */
export const DATABASE = Symbol('DATABASE');
/** The pg `Pool` of the runtime role. */
export const DATABASE_POOL = Symbol('DATABASE_POOL');
/** The ioredis client of the API process. */
export const VALKEY = Symbol('VALKEY');
/** The HTTP process's `CacheInvalidationBus` (runtime/cache). */
export const CACHE_INVALIDATION = Symbol('CACHE_INVALIDATION');
/** The `SecretBox` that seals credentials (runtime/security/key-management). */
export const SECRET_BOX = Symbol('SECRET_BOX');
/** The `DependencyCheck`s behind `GET /readyz`. */
export const READINESS_CHECKS = Symbol('READINESS_CHECKS');
/** The `VersionInfo` behind `GET /version`. */
export const VERSION_INFO = Symbol('VERSION_INFO');
/** The worker's `EmailProvider` (runtime/email). */
export const EMAIL_PROVIDER = Symbol('EMAIL_PROVIDER');
/** The HTTP process's `RateLimiter` (runtime/http/rate-limit). */
export const RATE_LIMITER = Symbol('RATE_LIMITER');
/** The `IdempotencyStore` of the endpoint interceptor (runtime/http/idempotency). */
export const IDEMPOTENCY_STORE = Symbol('IDEMPOTENCY_STORE');
/** The `StoreAccess` of the tenant interceptor, provided by the tenancy module. */
export const STORE_ACCESS = Symbol('STORE_ACCESS');
/** The `ApiClients` of the request pipeline, provided by the apps module. */
export const API_CLIENTS = Symbol('API_CLIENTS');
/** The `StaffAccess` of Platform API routes, provided by the platform module. */
export const STAFF_ACCESS = Symbol('STAFF_ACCESS');
/** The `StorefrontAccess` of Storefront API routes, provided by the storefront module. */
export const STOREFRONT_ACCESS = Symbol('STOREFRONT_ACCESS');
/** The `JobProcessor`s a worker process runs. */
export const JOB_PROCESSORS = Symbol('JOB_PROCESSORS');

/** The event subscribers of the worker (`EventSubscriber[]`), which the relay publishes to. */
export const EVENT_SUBSCRIBERS = Symbol('EVENT_SUBSCRIBERS');
