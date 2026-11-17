// What both entry points do before and after the application exists.
import { EnvValidationError } from '@sb/config/env';
import type { Logger } from 'pino';

import { type ApiEnv, loadApiEnv } from '../../env.ts';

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

/** Logs why start-up failed and exits: open connections must not keep a broken process alive. */
export function exitAfterStartFailure(logger: Logger, event: string, error: unknown): never {
  logger.fatal({ event, err: error }, 'Start-up failed');
  process.exit(1);
}
