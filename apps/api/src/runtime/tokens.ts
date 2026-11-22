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
/** The `DependencyCheck`s behind `GET /readyz`. */
export const READINESS_CHECKS = Symbol('READINESS_CHECKS');
/** The `VersionInfo` behind `GET /version`. */
export const VERSION_INFO = Symbol('VERSION_INFO');
/** The worker's `EmailProvider` (runtime/email). */
export const EMAIL_PROVIDER = Symbol('EMAIL_PROVIDER');
/** The `StoreAccess` of the tenant interceptor, provided by the tenancy module. */
export const STORE_ACCESS = Symbol('STORE_ACCESS');
/** The `JobProcessor`s a worker process runs. */
export const JOB_PROCESSORS = Symbol('JOB_PROCESSORS');
