// Every use case of the module, built once from its dependencies.
import { IssueAccountEmail } from './account-emails.ts';
import { FindAccounts, RegisterInvitedAccount } from './accounts.ts';
import { RequestPasswordReset, ResetPassword } from './password-reset.ts';
import type { IdentityDependencies } from './ports.ts';
import { DeleteSpentCredentials } from './retention.ts';
import { ResendVerification, SignUp, VerifyEmail } from './registration.ts';
import {
  AuthenticateSession,
  ListSessions,
  RevokeOtherSessions,
  RevokeSession,
  SignIn,
  SignOut,
} from './sessions.ts';

export interface IdentityUseCases {
  readonly signUp: SignUp;
  readonly verifyEmail: VerifyEmail;
  readonly resendVerification: ResendVerification;
  readonly signIn: SignIn;
  readonly signOut: SignOut;
  readonly authenticate: AuthenticateSession;
  readonly listSessions: ListSessions;
  readonly revokeSession: RevokeSession;
  readonly revokeOtherSessions: RevokeOtherSessions;
  readonly requestPasswordReset: RequestPasswordReset;
  readonly resetPassword: ResetPassword;
  readonly issueAccountEmail: IssueAccountEmail;
  readonly findAccounts: FindAccounts;
  readonly registerInvitedAccount: RegisterInvitedAccount;
  readonly deleteSpentCredentials: DeleteSpentCredentials;
}

export function createIdentityUseCases(deps: IdentityDependencies): IdentityUseCases {
  return Object.freeze({
    signUp: new SignUp(deps),
    verifyEmail: new VerifyEmail(deps),
    resendVerification: new ResendVerification(deps),
    signIn: new SignIn(deps),
    signOut: new SignOut(deps),
    authenticate: new AuthenticateSession(deps),
    listSessions: new ListSessions(deps),
    revokeSession: new RevokeSession(deps),
    revokeOtherSessions: new RevokeOtherSessions(deps),
    requestPasswordReset: new RequestPasswordReset(deps),
    resetPassword: new ResetPassword(deps),
    issueAccountEmail: new IssueAccountEmail(deps),
    findAccounts: new FindAccounts(deps),
    registerInvitedAccount: new RegisterInvitedAccount(deps),
    deleteSpentCredentials: new DeleteSpentCredentials(deps),
  });
}
