// The public interface of the domains module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { PlatformDomains } from './application/platform-domains.ts';
export { DomainDirectory } from './infrastructure/domain-directory.ts';
export { DomainsModule } from './domains.module.ts';
