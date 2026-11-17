import { type DynamicModule, Global, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { createUuidV7Generator, systemClock } from '@sb/core';
import type { Logger } from 'pino';

import type { ApiEnv } from '../env.ts';
import { API_ENV, CLOCK, ID_GENERATOR, LOGGER } from './tokens.ts';

/** The configuration, logger, clock and identifier generator, available to every module. */
@Global()
@Module({})
export class RuntimeModule {
  static forRoot(env: ApiEnv, logger: Logger): DynamicModule {
    return {
      module: RuntimeModule,
      imports: [DiscoveryModule],
      providers: [
        { provide: API_ENV, useValue: env },
        { provide: LOGGER, useValue: logger },
        { provide: CLOCK, useValue: systemClock },
        { provide: ID_GENERATOR, useValue: createUuidV7Generator() },
      ],
      exports: [API_ENV, LOGGER, CLOCK, ID_GENERATOR],
    };
  }
}
