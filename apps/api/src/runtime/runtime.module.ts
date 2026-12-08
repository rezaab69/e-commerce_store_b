import { type DynamicModule, Global, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { createUuidV7Generator, systemClock } from '@sb/core';
import { type ErrorReporter, NO_ERROR_REPORTER } from '@sb/telemetry';
import type { Logger } from 'pino';

import type { ApiEnv } from '../env.ts';
import { API_ENV, CLOCK, ERROR_REPORTER, ID_GENERATOR, LOGGER } from './tokens.ts';

/**
 * The configuration, logger, error reporter, clock and identifier generator, available to every
 * module.
 */
@Global()
@Module({})
export class RuntimeModule {
  static forRoot(
    env: ApiEnv,
    logger: Logger,
    errors: ErrorReporter = NO_ERROR_REPORTER,
  ): DynamicModule {
    return {
      module: RuntimeModule,
      imports: [DiscoveryModule],
      providers: [
        { provide: API_ENV, useValue: env },
        { provide: LOGGER, useValue: logger },
        { provide: ERROR_REPORTER, useValue: errors },
        { provide: CLOCK, useValue: systemClock },
        { provide: ID_GENERATOR, useValue: createUuidV7Generator() },
      ],
      exports: [API_ENV, LOGGER, ERROR_REPORTER, CLOCK, ID_GENERATOR],
    };
  }
}
