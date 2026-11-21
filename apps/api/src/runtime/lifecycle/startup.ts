// What both entry points do before and after the application exists.
import { EnvValidationError } from '@sb/config/env';
import { createErrorReporter, type ErrorReporter, releaseName } from '@sb/telemetry';
import type { Logger } from 'pino';

import { type ApiEnv, loadApiEnv } from '../../env.ts';
import type { ApiService } from '../logging/logger.ts';
import { processTelemetry } from '../telemetry/process-telemetry.ts';

/** How long a dying process waits for its error reports to be sent. */
const FATAL_FLUSH_TIMEOUT_MS = 2_000;

/** The configuration, or exit with code 1 and every problem listed: the process refuses to start. */
export function loadEnvOrExit(): ApiEnv {
  try {
    return loadApiEnv();
  } catch (error) {
    if (error instanceof EnvValidationError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }
}

/** The process's error reporter: reports go to `ERROR_TRACKING_DSN`, or nowhere without one. */
export function createProcessErrorReporter(env: ApiEnv, service: ApiService): ErrorReporter {
  return createErrorReporter({
    dsn: env.ERROR_TRACKING_DSN,
    service,
    release: releaseName(env.RELEASE_COMMIT),
    environment: env.APP_ENV,
  });
}

export interface FatalReporting {
  readonly logger: Logger;
  readonly errors: ErrorReporter;
}

/**
 * Logs and reports an error that ends the process, waits briefly for the report to be sent, and
 * exits with code 1: open connections must not keep a broken process alive.
 */
export async function exitAfterFatalError(
  { logger, errors }: FatalReporting,
  event: string,
  error: unknown,
): Promise<never> {
  logger.fatal({ event, err: error }, 'The process cannot continue');
  errors.report(error, { level: 'fatal', tags: { event } });
  await errors.flush(FATAL_FLUSH_TIMEOUT_MS);
  process.exit(1);
}

/**
 * The last step of a graceful shutdown, after the application has closed: send what it reported,
 * then export and stop telemetry.
 */
export async function closeObservability(errors: ErrorReporter): Promise<void> {
  await errors.flush(FATAL_FLUSH_TIMEOUT_MS);
  await processTelemetry().shutdown();
}

/**
 * An uncaught exception, or a rejected promise nobody handled (which Node.js raises as one), leaves
 * the process in an unknown state: it is logged and reported, and the process exits.
 */
export function onUncaughtErrors(reporting: FatalReporting): void {
  process.on('uncaughtException', (error, origin) => {
    void exitAfterFatalError(
      reporting,
      origin === 'unhandledRejection'
        ? 'process.unhandled_rejection'
        : 'process.uncaught_exception',
      error,
    );
  });
}
