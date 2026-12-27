// The public interface of the identity module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { IdentityModule, IdentityWorkerModule } from './identity.module.ts';
export { Argon2PasswordHasher } from './infrastructure/argon2-password-hasher.ts';
export { AccountCreationHooks } from './infrastructure/account-creation-hooks.ts';
export { SignUpAdmission } from './infrastructure/sign-up-admission.ts';
export { AccountEmailProcessor } from './interface/account-email.processor.ts';
export { CredentialCleanupProcessor } from './interface/credential-cleanup.processor.ts';
export { IdentityAccounts } from './interface/accounts.ts';
export { INVALID_CREDENTIALS, reauthenticationRequired } from './application/outcomes.ts';
export { ConsoleIdentity, type StaffAccount } from './interface/console-identity.ts';
export {
  clearedCookie,
  clearedExternalCookie,
  cookieOf,
  externalCookie,
  readCookie,
  readExternalRequest,
} from './interface/session-cookie.ts';
export { SessionAuthenticator, type SignedInUser } from './interface/session-authenticator.ts';
