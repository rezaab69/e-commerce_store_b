import { Module } from '@nestjs/common';

import type { ApiEnv } from '../../env.ts';
import { API_ENV } from '../../runtime/tokens.ts';
import { PlatformDomains } from './application/platform-domains.ts';
import { PostgresDomainRepository } from './infrastructure/postgres-domain-repository.ts';

/** The domains module; its responsibility is its row in system architecture §6.1. */
@Module({
  providers: [
    {
      provide: PlatformDomains,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): PlatformDomains =>
        new PlatformDomains(new PostgresDomainRepository(), env.STORES_DOMAIN),
    },
  ],
  exports: [PlatformDomains],
})
export class DomainsModule {}
