// The public interface of the storefront module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { StorefrontModule, StorefrontWorkerModule } from './storefront.module.ts';
export { CacheInvalidationProcessor } from './interface/cache-invalidation.processor.ts';
export { CacheInvalidationSubscriber } from './interface/cache-invalidation.subscriber.ts';
