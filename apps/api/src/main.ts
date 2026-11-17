// Entry point of the HTTP process (`pnpm --filter @sb/api start`, or `pnpm dev`).
import 'reflect-metadata';

import { createUuidV7Generator } from '@sb/core';

import { AppModule } from './app.module.ts';
import { ReadinessService } from './runtime/health/readiness.ts';
import { createHttpApp } from './runtime/http/http-app.ts';
import { createShutdown, onSignals } from './runtime/lifecycle/shutdown.ts';
import { exitAfterStartFailure, loadEnvOrExit } from './runtime/lifecycle/startup.ts';
import { createLogger } from './runtime/logging/logger.ts';
import { readPackageVersion } from './runtime/version.ts';

const env = loadEnvOrExit();
const logger = createLogger({
  service: 'api',
  level: env.LOG_LEVEL,
  environment: env.APP_ENV,
  version: readPackageVersion(),
});

try {
  const app = await createHttpApp(AppModule.forRoot(env, logger), {
    env,
    logger,
    ids: createUuidV7Generator(),
  });
  await app.listen({ host: env.HOST, port: env.PORT });
  logger.info({ event: 'api.listening', host: env.HOST, port: env.PORT }, 'API listening');

  const readiness = app.get(ReadinessService);
  onSignals(
    createShutdown({
      beforeClose: () => {
        readiness.markShuttingDown();
      },
      delayMs: env.SHUTDOWN_DELAY_MS,
      close: () => app.close(),
      timeoutMs: env.SHUTDOWN_TIMEOUT_MS,
      logger,
      exit: (code) => process.exit(code),
    }),
  );
} catch (error) {
  exitAfterStartFailure(logger, 'api.start_failed', error);
}
