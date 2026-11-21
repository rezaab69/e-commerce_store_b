// The Auth API (API design §10.1; security §5.1): sign-up and email verification, sign-in and
// sign-out, password reset, and the caller's sessions. The session travels in the
// `__Host-sb_session` cookie, which these routes set and clear; it is never in a body. Every route
// that takes an email answers the same whether or not an account has it (threat T20).
import { z } from 'zod';

import { typeIdSchema } from './ids.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';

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

export const SessionList = z
  .object({
    data: z.array(Session),
    page: z.object({ nextCursor: z.string().nullable(), hasMore: z.boolean() }),
  })
  .meta({ id: 'SessionList', description: 'Active sessions, most recently used first.' });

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
    'email and a wrong password get the same answer. Failures slow down further attempts.',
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

export const AUTH_ROUTES = Object.freeze([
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
] as const);
