import { type DynamicModule, Module } from '@nestjs/common';
import type { ErrorReporter } from '@sb/telemetry';
import type { Logger } from 'pino';

import type { ApiEnv } from './env.ts';
import { AccountEmailProcessor, IdentityWorkerModule } from './modules/identity/index.ts';
import { DatabaseModule } from './runtime/database/database.module.ts';
import { EmailModule } from './runtime/email/email.module.ts';
import { SampleEchoProcessor } from './runtime/queue/sample.ts';
import { type JobProcessor, WorkerHost } from './runtime/queue/worker-host.ts';
import { RuntimeModule } from './runtime/runtime.module.ts';
import { JOB_PROCESSORS } from './runtime/tokens.ts';

/** The root module of the worker process: no HTTP server, only job processors. */
@Module({})
export class WorkerModule {
  static forRoot(env: ApiEnv, logger: Logger, errors?: ErrorReporter): DynamicModule {
    return {
      module: WorkerModule,
      imports: [
        RuntimeModule.forRoot(env, logger, errors),
        DatabaseModule,
        EmailModule,
        IdentityWorkerModule,
      ],
      providers: [
        SampleEchoProcessor,
        {
          provide: JOB_PROCESSORS,
          inject: [SampleEchoProcessor, AccountEmailProcessor],
          useFactory: (...processors: JobProcessor[]): JobProcessor[] => processors,
        },
        WorkerHost,
      ],
    };
  }
}
