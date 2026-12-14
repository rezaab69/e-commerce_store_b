import { Module } from '@nestjs/common';
import type { RuntimeDatabase } from '@sb/db';

import type { ApiEnv } from '../../env.ts';
import { API_ENV, DATABASE } from '../../runtime/tokens.ts';
import { PlatformDomains } from './application/platform-domains.ts';
import { DomainDirectory } from './infrastructure/domain-directory.ts';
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
    {
      provide: DomainDirectory,
      inject: [DATABASE],
      useFactory: (db: RuntimeDatabase) => new DomainDirectory(db),
    },
  ],
  exports: [PlatformDomains, DomainDirectory],
})
export class DomainsModule {}
