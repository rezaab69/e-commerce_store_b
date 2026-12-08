// Entry point of the worker process (`pnpm --filter @sb/api start:worker`, or `pnpm dev`). It runs
// after the telemetry preload: `node --import ./dist/telemetry.js dist/worker.js`.
import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';

import { createShutdown, onSignals } from './runtime/lifecycle/shutdown.ts';
import {
  closeObservability,
  createProcessErrorReporter,
  exitAfterFatalError,
  loadEnvOrExit,
  onUncaughtErrors,
} from './runtime/lifecycle/startup.ts';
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
const errors = createProcessErrorReporter(env, 'worker');
onUncaughtErrors({ logger, errors });

try {
  // Creating the application context also initializes it, which starts the queue workers.
  const app = await NestFactory.createApplicationContext(
    WorkerModule.forRoot(env, logger, errors),
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- Nest declares its options as a class; an object literal is its documented form
    { logger: new NestPinoLogger(logger), abortOnError: false },
  );
  onSignals(
    createShutdown({
      // Nothing routes traffic to a worker, so there is nothing to wait for before draining.
      delayMs: 0,
      close: async () => {
        await app.close();
        await closeObservability(errors);
      },
      timeoutMs: env.SHUTDOWN_TIMEOUT_MS,
      logger,
      exit: (code) => process.exit(code),
    }),
  );
} catch (error) {
  await exitAfterFatalError({ logger, errors }, 'worker.start_failed', error);
}
