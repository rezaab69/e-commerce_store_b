// The Auth API (API design §10.1; security §5.1): sign-up and email verification, sign-in and
// sign-out, password reset, and the caller's sessions. The session travels in the
// `__Host-sb_session` cookie, which these routes set and clear; it is never in a body. Every route
// that takes an email answers the same whether or not an account has it (threat T20).
import { z } from 'zod';

import { typeIdSchema } from './ids.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { listOf } from './list.ts';

const tags = ['Auth'];
const sessionTags = ['Sessions'];

/** The name of the session cookie (security §5.1). */
export const SESSION_COOKIE = '__Host-sb_session';

/** Security §5.1: at least 10 characters, no composition rules; checked for breaches on use. */
export const PASSWORD_MIN_LENGTH = 10;

/** Bounds the hashing cost of a request, far above what a person types. */
export const PASSWORD_MAX_LENGTH = 256;

export const UserId = typeIdSchema('user');

export const SessionId = typeIdSchema('session');

export const EmailAddress = z
  .email()
  .max(254)
  .meta({ description: 'Compared case-insensitively.', examples: ['ada@example.com'] });

export const NewPassword = z
  .string()
  .min(PASSWORD_MIN_LENGTH)
  .max(PASSWORD_MAX_LENGTH)
  .meta({
    description:
      `At least ${String(PASSWORD_MIN_LENGTH)} characters, any characters. A password that ` +
      'appears in breached-password data is refused with the issue code `breached_password`.',
  });

/** An emailed single-use token, taken from the link the email contains. */
const EmailedToken = z.string().min(1).max(200);

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const SignUpRequest = z
  .object({
    email: EmailAddress,
    password: NewPassword,
    name: z.string().min(1).max(200),
    locale: z
      .string()
      .regex(/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/)
      .max(35)
      .optional()
      .meta({
        description:
          'The language of emails and of the admin, as a BCP 47 tag. An unsupported language ' +
          'falls back to English.',
      }),
  })
  .meta({ id: 'SignUpRequest' });

export const EmailRequest = z.object({ email: EmailAddress }).meta({ id: 'EmailRequest' });

export const VerifyEmailRequest = z
  .object({ token: EmailedToken })
  .meta({ id: 'VerifyEmailRequest' });

export const SignInRequest = z
  .object({
    email: EmailAddress,
    password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
    challengeToken: z
      .string()
      .min(1)
      .max(4_096)
      .optional()
      .meta({
        description:
          'The response of the bot challenge, required after repeated failures (issue code ' +
          '`challenge_required` on this field).',
      }),
  })
  .meta({ id: 'SignInRequest' });

export const ResetPasswordRequest = z
  .object({ token: EmailedToken, password: NewPassword })
  .meta({ id: 'ResetPasswordRequest' });

export const AuthUser = z
  .object({
    id: UserId,
    email: z.string(),
    name: z.string(),
    locale: z.string(),
    emailVerified: z.boolean(),
  })
  .meta({ id: 'AuthUser', description: 'The signed-in user.' });

export const SignedIn = z
  .object({
    user: AuthUser,
    session: z.object({ id: SessionId, expiresAt: Timestamp }),
  })
  .meta({ id: 'SignedIn', description: 'The new session; its token is in the cookie only.' });

export const Session = z
  .object({
    id: SessionId,
    current: z.boolean().meta({ description: 'Whether this request was made with it.' }),
    ip: z.string().nullable(),
    userAgent: z.string().nullable(),
    createdAt: Timestamp,
    lastSeenAt: Timestamp,
    expiresAt: Timestamp,
  })
  .meta({ id: 'Session', description: 'A signed-in session of the caller.' });

export const SessionList = listOf(Session).meta({
  id: 'SessionList',
  description: 'Active sessions, most recently used first.',
});

export const signUp = defineRoute({
  operationId: 'signUp',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/signup',
  summary: 'Sign up',
  description:
    'Creates an account and emails a link to verify the address. The answer is the same when ' +
    'the address already has an account; its owner is told by email instead.',
  tags,
  body: SignUpRequest,
  responses: { 202: null, 422: Problem, 429: Problem },
});

export const verifyEmail = defineRoute({
  operationId: 'verifyEmail',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/verify-email',
  summary: 'Verify an email address',
  description: 'Consumes the single-use token of a verification email (valid for 24 hours).',
  tags,
  body: VerifyEmailRequest,
  responses: { 204: null, 422: Problem, 429: Problem },
});

export const resendVerificationEmail = defineRoute({
  operationId: 'resendVerificationEmail',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/verify-email/resend',
  summary: 'Resend the verification email',
  description: 'Sends a new link to an unverified account; earlier links stop working.',
  tags,
  body: EmailRequest,
  responses: { 202: null, 422: Problem, 429: Problem },
});

export const signIn = defineRoute({
  operationId: 'signIn',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/login',
  summary: 'Sign in',
  description:
    'Starts a session and sets its cookie, replacing the session the request carried. A wrong ' +
    'email and a wrong password get the same answer. Failures slow down further attempts. An ' +
    'account with a second factor answers `401 mfa_required`: the cookie then waits for the code, ' +
    'ten minutes long, and opens nothing before `POST /auth/v1/mfa/challenge`. A browser the ' +
    'account was not used from before is told to its owner by email.',
  tags,
  body: SignInRequest,
  responses: { 200: SignedIn, 401: Problem, 422: Problem, 429: Problem },
});

export const signOut = defineRoute({
  operationId: 'signOut',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/logout',
  summary: 'Sign out',
  description: 'Ends the session of the request, if any, and clears its cookie.',
  tags,
  responses: { 204: null },
});

export const requestPasswordReset = defineRoute({
  operationId: 'requestPasswordReset',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/password/forgot',
  summary: 'Request a password reset',
  description: 'Emails a reset link (valid for 60 minutes) if an account has the address.',
  tags,
  body: EmailRequest,
  responses: { 202: null, 422: Problem, 429: Problem },
});

export const resetPassword = defineRoute({
  operationId: 'resetPassword',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/password/reset',
  summary: 'Reset the password',
  description: 'Sets a new password with the token of a reset email and ends every session.',
  tags,
  body: ResetPasswordRequest,
  responses: { 204: null, 422: Problem, 429: Problem },
});

export const listSessions = defineRoute({
  operationId: 'listSessions',
  surface: 'auth',
  method: 'GET',
  path: '/auth/v1/sessions',
  summary: 'List my sessions',
  tags: sessionTags,
  responses: { 200: SessionList, 401: Problem },
});

export const revokeSession = defineRoute({
  operationId: 'revokeSession',
  surface: 'auth',
  method: 'DELETE',
  path: '/auth/v1/sessions/{sessionId}',
  summary: 'Revoke a session',
  description: 'Ends one of the caller’s sessions; ending the current one also clears the cookie.',
  tags: sessionTags,
  params: z.object({ sessionId: SessionId }),
  responses: { 204: null, 401: Problem, 404: Problem },
});

export const revokeOtherSessions = defineRoute({
  operationId: 'revokeOtherSessions',
  surface: 'auth',
  method: 'DELETE',
  path: '/auth/v1/sessions',
  summary: 'Revoke my other sessions',
  description: 'Ends every session of the caller except the current one.',
  tags: sessionTags,
  responses: { 204: null, 401: Problem },
});

const securityTags = ['Account security'];

const Code = z
  .string()
  .min(6)
  .max(40)
  .meta({
    description: 'Six digits from the authenticator app, or a recovery code, which works once.',
    examples: ['123456'],
  });

export const CodeRequest = z.strictObject({ code: Code }).meta({ id: 'CodeRequest' });

export const completeSignIn = defineRoute({
  operationId: 'completeSignIn',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/mfa/challenge',
  summary: 'Give the second factor',
  description:
    'Finishes a sign-in that answered `mfa_required`, with a new session token in the cookie. ' +
    'Attempts are limited per account, also over an hour.',
  tags,
  body: CodeRequest,
  responses: { 200: SignedIn, 401: Problem, 422: Problem, 429: Problem },
});

const Base64Url = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[\w-]+$/);

/** What the browser says of a passkey (WebAuthn, `PublicKeyCredential.toJSON()`). */
const credential = {
  id: Base64Url(1_400),
  rawId: Base64Url(1_400),
  type: z.literal('public-key'),
  authenticatorAttachment: z.string().max(40).nullish(),
  clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
};

const PasskeyAttestation = z
  .object({
    ...credential,
    response: z.object({
      clientDataJSON: Base64Url(8_192),
      attestationObject: Base64Url(65_536),
      transports: z.array(z.string().max(40)).max(10).optional(),
    }),
  })
  .meta({ id: 'PasskeyAttestation', description: 'What `navigator.credentials.create()` gave.' });

const PasskeyAssertion = z
  .object({
    ...credential,
    response: z.object({
      clientDataJSON: Base64Url(8_192),
      authenticatorData: Base64Url(8_192),
      signature: Base64Url(8_192),
      userHandle: Base64Url(200).nullish(),
    }),
  })
  .meta({ id: 'PasskeyAssertion', description: 'What `navigator.credentials.get()` gave.' });

const PasskeyOptions = z
  .object({
    options: z.looseObject({ challenge: z.string() }).meta({
      description: 'For the browser as they are: the `publicKey` of WebAuthn, as JSON.',
    }),
  })
  .meta({ id: 'PasskeyOptions', description: 'Good for five minutes, and for one answer.' });

export const PASSKEYS_MAX = 20;

const Passkey = z
  .object({
    id: typeIdSchema('passkey'),
    name: z.string(),
    isSynced: z.boolean().meta({
      description: 'Kept by a password manager on several devices, not by one device alone.',
    }),
    createdAt: Timestamp,
    lastUsedAt: Timestamp.nullable(),
  })
  .meta({ id: 'Passkey' });

export const startPasskeySignIn = defineRoute({
  operationId: 'startPasskeySignIn',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/passkeys/challenge',
  summary: 'Begin to sign in, or to confirm who I am, with a passkey',
  description: 'The same for everybody: it says nothing about any account.',
  tags,
  responses: { 200: PasskeyOptions, 429: Problem },
});

export const signInWithPasskey = defineRoute({
  operationId: 'signInWithPasskey',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/passkeys/sign-in',
  summary: 'Sign in with a passkey',
  description:
    'In place of the password and of the second factor: a passkey is a device one has, opened ' +
    'with a finger, a face or a PIN. It also finishes a sign-in that answered `mfa_required`.',
  tags,
  body: PasskeyAssertion,
  responses: { 200: SignedIn, 401: Problem, 422: Problem, 429: Problem },
});

export const startPasskey = defineRoute({
  operationId: 'startPasskey',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/passkeys/options',
  summary: 'Begin to add a passkey',
  description: `409 with ${String(PASSKEYS_MAX)} passkeys.`,
  tags: securityTags,
  stepUp: true,
  responses: { 200: PasskeyOptions, 401: Problem, 403: Problem, 409: Problem },
});

export const AddPasskeyRequest = z
  .strictObject({ name: z.string().trim().min(1).max(60), passkey: PasskeyAttestation })
  .meta({ id: 'AddPasskeyRequest' });

export const addPasskey = defineRoute({
  operationId: 'addPasskey',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/passkeys',
  summary: 'Add a passkey',
  description:
    'The owner of the account is told by email. A passkey that does not verify is a 422 issue ' +
    '`not_verified` on `passkey`.',
  tags: securityTags,
  body: AddPasskeyRequest,
  responses: { 201: Passkey, 401: Problem, 409: Problem, 422: Problem },
});

export const removePasskey = defineRoute({
  operationId: 'removePasskey',
  surface: 'auth',
  method: 'DELETE',
  path: '/auth/v1/passkeys/{passkeyId}',
  summary: 'Remove a passkey',
  tags: securityTags,
  stepUp: true,
  params: z.object({ passkeyId: typeIdSchema('passkey') }),
  responses: { 204: null, 401: Problem, 403: Problem, 404: Problem },
});

export const ReauthenticateRequest = z
  .strictObject({
    password: z.string().min(1).max(PASSWORD_MAX_LENGTH).optional(),
    code: Code.optional(),
    passkey: PasskeyAssertion.optional(),
  })
  .meta({
    id: 'ReauthenticateRequest',
    description:
      '`code` for an account with a second factor, `password` for any other, or a `passkey` of ' +
      'the account in place of either.',
  });

export const reauthenticate = defineRoute({
  operationId: 'reauthenticate',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/reauthenticate',
  summary: 'Confirm who I am',
  description:
    'For the actions that answer `reauthentication_required`: they work for the next 15 minutes ' +
    'in this session.',
  tags: securityTags,
  body: ReauthenticateRequest,
  responses: { 204: null, 401: Problem, 422: Problem, 429: Problem },
});

const AccountSecurity = z
  .object({
    mfa: z.object({
      enabledAt: Timestamp.nullable(),
      recoveryCodesLeft: z.int(),
    }),
    passkeys: z.array(Passkey),
    externalAccounts: z.array(
      z.object({ id: typeIdSchema('externalAccount'), email: z.string(), createdAt: Timestamp }),
    ),
  })
  .meta({ id: 'AccountSecurity' });

export const getAccountSecurity = defineRoute({
  operationId: 'getAccountSecurity',
  surface: 'auth',
  method: 'GET',
  path: '/auth/v1/security',
  summary: 'How my account is protected',
  tags: securityTags,
  responses: { 200: AccountSecurity, 401: Problem },
});

export const enrollMfa = defineRoute({
  operationId: 'enrollMfa',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/mfa/enroll',
  summary: 'Start to set up an authenticator app',
  description:
    'A new secret for the app, shown this once. Nothing is asked at sign-in until a first code ' +
    'confirmed it; starting again replaces it. 409 when an app is set up already.',
  tags: securityTags,
  stepUp: true,
  responses: {
    200: z
      .object({
        secret: z.string().meta({ description: 'Base32, to type in by hand.' }),
        uri: z.string().meta({ description: '`otpauth://…`, for a QR code.' }),
      })
      .meta({ id: 'MfaEnrollment' }),
    401: Problem,
    403: Problem,
    409: Problem,
  },
});

const RecoveryCodes = z
  .object({ recoveryCodes: z.array(z.string()) })
  .meta({ id: 'RecoveryCodes', description: 'Ten codes that work once each, shown only now.' });

export const confirmMfa = defineRoute({
  operationId: 'confirmMfa',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/mfa/verify',
  summary: 'Finish setting up the authenticator app',
  description: 'With a first code of the app. Every other session of the account ends.',
  tags: securityTags,
  body: CodeRequest,
  responses: { 200: RecoveryCodes, 401: Problem, 409: Problem, 422: Problem, 429: Problem },
});

export const disableMfa = defineRoute({
  operationId: 'disableMfa',
  surface: 'auth',
  method: 'DELETE',
  path: '/auth/v1/mfa',
  summary: 'Remove the authenticator app',
  description: 'And its recovery codes. The owner of the account is told by email.',
  tags: securityTags,
  stepUp: true,
  responses: { 204: null, 401: Problem, 403: Problem, 409: Problem },
});

export const replaceRecoveryCodes = defineRoute({
  operationId: 'replaceRecoveryCodes',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/mfa/recovery-codes',
  summary: 'Make new recovery codes',
  description: 'The ones before stop working.',
  tags: securityTags,
  stepUp: true,
  responses: { 200: RecoveryCodes, 401: Problem, 403: Problem, 409: Problem },
});

const SIGN_IN_OUTCOMES = ['succeeded', 'wrong_password', 'wrong_code'] as const;

const SIGN_IN_METHODS = ['password', 'app_code', 'recovery_code', 'external', 'passkey'] as const;

const SignInRecord = z
  .object({
    id: typeIdSchema('signIn'),
    outcome: z.enum(SIGN_IN_OUTCOMES),
    method: z.enum(SIGN_IN_METHODS),
    ip: z.string().nullable(),
    userAgent: z.string().nullable(),
    occurredAt: Timestamp,
  })
  .meta({ id: 'SignInRecord' });

export const listSignIns = defineRoute({
  operationId: 'listSignIns',
  surface: 'auth',
  method: 'GET',
  path: '/auth/v1/sign-ins',
  summary: 'List the sign-ins to my account',
  description: 'The last 100 of the last 90 days, newest first, also those that failed.',
  tags: securityTags,
  responses: { 200: listOf(SignInRecord).meta({ id: 'SignInRecordList' }), 401: Problem },
});

export const getExternalSignIn = defineRoute({
  operationId: 'getExternalSignIn',
  surface: 'auth',
  method: 'GET',
  path: '/auth/v1/external',
  summary: 'The external identity provider, if there is one',
  tags,
  responses: {
    200: z
      .object({ provider: z.object({ name: z.string() }).nullable() })
      .meta({ id: 'ExternalSignIn' }),
  },
});

export const startExternalSignIn = defineRoute({
  operationId: 'startExternalSignIn',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/external/start',
  summary: 'Sign in at the external identity provider',
  description:
    'Where to send the browser (OpenID Connect, authorization code with PKCE). It comes back to ' +
    'the admin with `code` and `state`; a cookie of ten minutes ties them to this browser.',
  tags,
  responses: {
    200: z.object({ redirectUrl: z.url() }).meta({ id: 'ExternalSignInStart' }),
    404: Problem,
    503: Problem,
  },
});

export const completeExternalSignIn = defineRoute({
  operationId: 'completeExternalSignIn',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/external/complete',
  summary: 'Come back from the external identity provider',
  description:
    'Signs in to the account that is linked to the one there, or that has its verified email ' +
    'address, and otherwise creates one. A second factor set up here is asked for as well.',
  tags,
  body: z
    .strictObject({ code: z.string().min(1).max(4_096), state: z.string().min(1).max(200) })
    .meta({ id: 'CompleteExternalSignInRequest' }),
  responses: {
    200: SignedIn,
    401: Problem,
    403: Problem,
    404: Problem,
    422: Problem,
    429: Problem,
    503: Problem,
  },
});

export const removeExternalAccount = defineRoute({
  operationId: 'removeExternalAccount',
  surface: 'auth',
  method: 'DELETE',
  path: '/auth/v1/external-accounts/{externalAccountId}',
  summary: 'Unlink an external account',
  tags: securityTags,
  stepUp: true,
  params: z.object({ externalAccountId: typeIdSchema('externalAccount') }),
  responses: { 204: null, 401: Problem, 403: Problem, 404: Problem },
});

export const enterSupportSession = defineRoute({
  operationId: 'enterSupportSession',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/support-session',
  summary: 'Begin a visit of platform staff',
  description:
    'Exchanges the code of a visit begun in the platform console, once and within a minute, for a ' +
    'session that opens that store alone and ends with the visit.',
  tags: sessionTags,
  body: z.object({ code: z.string().min(1).max(200) }).meta({ id: 'EnterSupportSessionRequest' }),
  responses: {
    200: z.object({ storeId: typeIdSchema('store') }).meta({ id: 'SupportSession' }),
    401: Problem,
    422: Problem,
    429: Problem,
  },
});

const preferenceTags = ['Account preferences'];

const Preferences = z
  .object({
    locale: z.string().meta({ description: 'The language of the admin and of emails, BCP 47.' }),
    tips: z.boolean().meta({ description: 'Whether emails help them along with a new store.' }),
  })
  .meta({ id: 'AccountPreferences' });

export const getMyPreferences = defineRoute({
  operationId: 'getMyPreferences',
  surface: 'auth',
  method: 'GET',
  path: '/auth/v1/preferences',
  summary: 'What I chose for my account',
  tags: preferenceTags,
  responses: { 200: Preferences, 401: Problem },
});

export const updateMyPreferences = defineRoute({
  operationId: 'updateMyPreferences',
  surface: 'auth',
  method: 'PATCH',
  path: '/auth/v1/preferences',
  summary: 'Change what I chose for my account',
  tags: preferenceTags,
  body: z
    .strictObject({ locale: z.enum(['en', 'fa']).optional(), tips: z.boolean().optional() })
    .meta({ id: 'UpdateAccountPreferencesRequest' }),
  responses: { 200: Preferences, 401: Problem, 422: Problem },
});

export const stopOnboardingEmails = defineRoute({
  operationId: 'stopOnboardingEmails',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/preferences/stop-tips',
  summary: 'Stop the onboarding emails',
  description: 'With the token of the link in such an email, and no session.',
  tags: preferenceTags,
  body: z
    .strictObject({ token: z.string().min(1).max(200) })
    .meta({ id: 'StopOnboardingEmailsRequest' }),
  responses: { 204: null, 404: Problem, 422: Problem },
});

export const AUTH_ROUTES = Object.freeze([
  enterSupportSession,
  signUp,
  verifyEmail,
  resendVerificationEmail,
  signIn,
  signOut,
  requestPasswordReset,
  resetPassword,
  listSessions,
  revokeSession,
  revokeOtherSessions,
  completeSignIn,
  reauthenticate,
  startPasskeySignIn,
  signInWithPasskey,
  startPasskey,
  addPasskey,
  removePasskey,
  getAccountSecurity,
  enrollMfa,
  confirmMfa,
  disableMfa,
  replaceRecoveryCodes,
  listSignIns,
  getExternalSignIn,
  startExternalSignIn,
  completeExternalSignIn,
  removeExternalAccount,
  getMyPreferences,
  updateMyPreferences,
  stopOnboardingEmails,
] as const);
