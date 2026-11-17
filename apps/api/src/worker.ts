// Entry point of the worker process (`pnpm --filter @sb/api start:worker`, or `pnpm dev`).
import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';

import { createShutdown, onSignals } from './runtime/lifecycle/shutdown.ts';
import { exitAfterStartFailure, loadEnvOrExit } from './runtime/lifecycle/startup.ts';
import { createLogger } from './runtime/logging/logger.ts';
import { NestPinoLogger } from './runtime/logging/nest-logger.ts';
import { readPackageVersion } from './runtime/version.ts';
import { WorkerModule } from './worker.module.ts';

const env = loadEnvOrExit();
const logger = createLogger({
  service: 'worker',
  level: env.LOG_LEVEL,
  environment: env.APP_ENV,
  version: readPackageVersion(),
});

try {
  // Creating the application context also initializes it, which starts the queue workers.
  const app = await NestFactory.createApplicationContext(WorkerModule.forRoot(env, logger), {
    logger: new NestPinoLogger(logger),
    abortOnError: false,
  });
  onSignals(
    createShutdown({
      // Nothing routes traffic to a worker, so there is nothing to wait for before draining.
      delayMs: 0,
      close: () => app.close(),
      timeoutMs: env.SHUTDOWN_TIMEOUT_MS,
      logger,
      exit: (code) => process.exit(code),
    }),
  );
} catch (error) {
  exitAfterStartFailure(logger, 'worker.start_failed', error);
}
