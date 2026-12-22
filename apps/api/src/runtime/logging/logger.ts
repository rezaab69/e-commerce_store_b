// Structured JSON logs (infrastructure §8): one line per event, with the service, the environment
// and the correlation identifiers, and a redaction list that keeps secrets and personal data out
// (security §4 threat T17 and §6; engineering standards §4.2).
import { serializeError } from '@sb/telemetry';
import {
  type DestinationStream,
  destination as fileDestination,
  type LogFn,
  type Logger,
  pino,
  stdTimeFunctions,
} from 'pino';

import type { LOG_LEVELS } from '../../env.ts';
import { currentCorrelation } from '../correlation.ts';

export type LogLevel = (typeof LOG_LEVELS)[number];

/** The two processes built from this app. */
export type ApiService = 'api' | 'worker';

/**
 * Keys whose values never reach a log line, wherever they appear in a logged object (up to
 * `REDACTION_DEPTH` levels deep). Header names are lower case, as Node.js reports them.
 */
export const REDACTED_KEYS = Object.freeze([
  // Credentials and secrets
  'authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'password',
  'currentPassword',
  'newPassword',
  'passwordHash',
  'secret',
  'clientSecret',
  'apiKey',
  'token',
  'accessToken',
  'refreshToken',
  'idToken',
  'sessionToken',
  'privateKey',
  'signature',
  'otp',
  'verificationCode',
  'connectionString',
  // Of a merchant's payment provider, under both spellings (PAY-007)
  'credentials',
  'merchantId',
  'merchant_id',
  'DATABASE_URL',
  'VALKEY_URL',
  // Payment data, which should never reach the platform at all (security §8)
  'cardNumber',
  'cvc',
  'iban',
  // Personal data (security §10)
  'email',
  'phone',
  'firstName',
  'lastName',
  'fullName',
  'address1',
  'address2',
  'postalCode',
  'dateOfBirth',
  'ipAddress',
]);

export const REDACTION_DEPTH = 4;

export const REDACTED = '[redacted]';

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/**
 * Redaction paths for `keys` at the top level and under up to `depth` levels of objects:
 * `password`, `*.password`, `*.*.password` ... and `*["set-cookie"]` for keys that are not
 * identifiers.
 */
export function redactionPaths(keys: readonly string[], depth: number): string[] {
  const paths: string[] = [];
  for (const key of keys) {
    const identifier = IDENTIFIER.test(key);
    if (identifier) paths.push(key);
    for (let level = 1; level <= depth; level += 1) {
      const wildcards = Array.from({ length: level }, () => '*').join('.');
      paths.push(identifier ? `${wildcards}.${key}` : `${wildcards}["${key}"]`);
    }
  }
  return paths;
}

export interface LoggerOptions {
  readonly service: ApiService;
  readonly level: LogLevel;
  readonly environment: string;
  readonly version: string;
  /** Defaults to standard output, written synchronously so nothing is lost at exit. */
  readonly destination?: DestinationStream;
}

/**
 * Without a message of its own, pino uses an error's raw message as the line's `msg`, past the
 * serializer: `logger.error(error)` and `logger.error({ err })` get the error's safe message.
 */
function withSafeErrorMessage(this: Logger, args: Parameters<LogFn>, method: LogFn): void {
  const [first, ...rest] = args;
  if (rest.length === 0) {
    if (first instanceof Error) {
      method.call(this, { err: first }, serializeError(first).message);
      return;
    }
    const err: unknown =
      typeof first === 'object' && first !== null ? Reflect.get(first, 'err') : undefined;
    if (err instanceof Error) {
      method.call(this, first, serializeError(err).message);
      return;
    }
  }
  method.apply(this, args);
}

/** The process's logger. Every line carries the correlation of the current request or job. */
export function createLogger(options: LoggerOptions): Logger {
  return pino(
    {
      level: options.level,
      base: {
        service: options.service,
        environment: options.environment,
        version: options.version,
      },
      timestamp: stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
      // Errors keep their type, message, stack, causes and diagnostic codes, never the data values
      // drivers attach to them (pg's `detail`, drizzle-orm's query parameters).
      serializers: { err: serializeError },
      hooks: { logMethod: withSafeErrorMessage },
      redact: { paths: redactionPaths(REDACTED_KEYS, REDACTION_DEPTH), censor: REDACTED },
      mixin: () => ({ ...currentCorrelation() }),
    },
    options.destination ?? fileDestination({ dest: 1, sync: true }),
  );
}
