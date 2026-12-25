// The public interface of the domains module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { PlatformDomains } from './application/platform-domains.ts';
export { DomainDirectory } from './infrastructure/domain-directory.ts';
export { ClosedStoreDomainsSubscriber } from './interface/closed-store.subscriber.ts';
export { DomainChecksProcessor } from './interface/domain-jobs.processor.ts';
export { DomainsModule, DomainsWorkerModule } from './domains.module.ts';
