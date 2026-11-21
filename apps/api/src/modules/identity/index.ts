// The public interface of the identity module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { IdentityModule, IdentityWorkerModule } from './identity.module.ts';
export { AccountEmailProcessor } from './interface/account-email.processor.ts';
