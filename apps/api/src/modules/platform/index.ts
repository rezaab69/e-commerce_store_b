// The public interface of the platform module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { type FeatureFlags, STAFF_TOPIC } from './application/feature-flags.ts';
export { ConsoleSessionModule, PlatformModule } from './platform.module.ts';
export { FEATURE_FLAGS } from './platform.tokens.ts';
