// Structured JSON logs (infrastructure §8): one line per event, with the service, the environment
// and the correlation identifiers, and a redaction list that keeps secrets and personal data out
// (security §4 threat T17 and §6; engineering standards §4.2).
import {
  type DestinationStream,
  destination as fileDestination,
  type Logger,
  pino,
  stdSerializers,
  stdTimeFunctions,
} from 'pino';

import type { LOG_LEVELS } from '../../env.ts';
import { currentCorrelation } from '../correlation.ts';

export type LogLevel = (typeof LOG_LEVELS)[number];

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
  readonly service: 'api' | 'worker';
  readonly level: LogLevel;
  readonly environment: string;
  readonly version: string;
  /** Defaults to standard output, written synchronously so nothing is lost at exit. */
  readonly destination?: DestinationStream;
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
      serializers: { err: stdSerializers.err },
      redact: { paths: redactionPaths(REDACTED_KEYS, REDACTION_DEPTH), censor: REDACTED },
      mixin: () => ({ ...currentCorrelation() }),
    },
    options.destination ?? fileDestination({ dest: 1, sync: true }),
  );
}
