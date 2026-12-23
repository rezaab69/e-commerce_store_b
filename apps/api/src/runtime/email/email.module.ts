// The worker's EmailProvider (SMTP_URL, EMAIL_FROM, BOUNCE_ADDRESS), closed when the process stops.
import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';

import type { ApiEnv } from '../../env.ts';
import { API_ENV, EMAIL_PROVIDER } from '../tokens.ts';
import { createSmtpEmailProvider, type EmailProvider } from './email.ts';

@Injectable()
class EmailProviderCloser implements OnApplicationShutdown {
  readonly #provider: EmailProvider;

  constructor(@Inject(EMAIL_PROVIDER) provider: EmailProvider) {
    this.#provider = provider;
  }

  onApplicationShutdown(): void {
    this.#provider.close();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: EMAIL_PROVIDER,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): EmailProvider =>
        createSmtpEmailProvider({
          url: env.SMTP_URL,
          from: env.EMAIL_FROM,
          bounceAddress: env.BOUNCE_ADDRESS,
        }),
    },
    EmailProviderCloser,
  ],
  exports: [EMAIL_PROVIDER],
})
export class EmailModule {}
