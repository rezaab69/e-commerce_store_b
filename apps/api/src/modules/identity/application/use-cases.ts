// Every use case of the module, built once from its dependencies.
import { IssueAccountEmail } from './account-emails.ts';
import { GetAccountSecurity, ListSignIns, RemoveExternalAccount } from './account-security.ts';
import { FindAccounts, RegisterInvitedAccount } from './accounts.ts';
import { ExternalSignIn } from './external-sign-in.ts';
import { RequestPasswordReset, ResetPassword } from './password-reset.ts';
import { AddPasskey, BeginPasskey, PasskeySignIn, RemovePasskey } from './passkeys.ts';
import type { IdentityDependencies } from './ports.ts';
import { UpdatePreferences } from './preferences.ts';
import { DeleteSpentCredentials } from './retention.ts';
import { ResendVerification, SignUp, VerifyEmail } from './registration.ts';
import {
  CompleteSignIn,
  ConfirmSecondFactor,
  DisableSecondFactor,
  EnrollSecondFactor,
  Reauthenticate,
  ReplaceRecoveryCodes,
} from './second-factor.ts';
import { StaffIdentity } from './staff-identity.ts';
import { SupportVisits } from './support-visits.ts';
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
  readonly completeSignIn: CompleteSignIn;
  readonly reauthenticate: Reauthenticate;
  readonly enrollSecondFactor: EnrollSecondFactor;
  readonly confirmSecondFactor: ConfirmSecondFactor;
  readonly replaceRecoveryCodes: ReplaceRecoveryCodes;
  readonly disableSecondFactor: DisableSecondFactor;
  readonly getAccountSecurity: GetAccountSecurity;
  readonly listSignIns: ListSignIns;
  readonly removeExternalAccount: RemoveExternalAccount;
  readonly externalSignIn: ExternalSignIn;
  readonly passkeySignIn: PasskeySignIn;
  readonly beginPasskey: BeginPasskey;
  readonly addPasskey: AddPasskey;
  readonly removePasskey: RemovePasskey;
  readonly staffIdentity: StaffIdentity;
  readonly supportVisits: SupportVisits;
  readonly preferences: UpdatePreferences;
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
    completeSignIn: new CompleteSignIn(deps),
    reauthenticate: new Reauthenticate(deps),
    enrollSecondFactor: new EnrollSecondFactor(deps),
    confirmSecondFactor: new ConfirmSecondFactor(deps),
    replaceRecoveryCodes: new ReplaceRecoveryCodes(deps),
    disableSecondFactor: new DisableSecondFactor(deps),
    getAccountSecurity: new GetAccountSecurity(deps),
    listSignIns: new ListSignIns(deps),
    removeExternalAccount: new RemoveExternalAccount(deps),
    externalSignIn: new ExternalSignIn(deps),
    passkeySignIn: new PasskeySignIn(deps),
    beginPasskey: new BeginPasskey(deps),
    addPasskey: new AddPasskey(deps),
    removePasskey: new RemovePasskey(deps),
    staffIdentity: new StaffIdentity(deps),
    supportVisits: new SupportVisits(deps),
    preferences: new UpdatePreferences(deps),
  });
}
