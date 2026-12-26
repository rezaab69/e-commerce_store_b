// Signing in to the platform console (P7-WP4; security §13): with the staff member's own account,
// and always with its second factor. The session is the console's alone, in a cookie of its own, and
// short: the admin's session opens nothing here, and this one nothing there.
import { z } from 'zod';

import { AuthUser, CodeRequest, EmailAddress, PASSWORD_MAX_LENGTH } from './auth.ts';
import { PLATFORM_ROLES } from './platform-roles.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';

const tags = ['Console session'];

/** The name of the console's session cookie. */
export const CONSOLE_COOKIE = '__Host-sb_console';

const Provider = z.object({ provider: z.object({ name: z.string() }).nullable() });

export const ConsoleSession = z
  .object({
    user: AuthUser,
    role: z.enum(PLATFORM_ROLES),
    expiresAt: z.iso.datetime(),
  })
  .meta({ id: 'ConsoleSession', description: 'The staff member who is signed in.' });

export const signInToConsole = defineRoute({
  operationId: 'signInToConsole',
  surface: 'platform',
  method: 'POST',
  path: '/platform/v1/session',
  summary: 'Sign in with a password',
  description:
    'The first of two steps: the right password of a staff member answers 204, with a cookie that ' +
    'opens nothing until the code is given. An account that is not staff, or has no second factor, ' +
    'answers like a wrong password.',
  tags,
  body: z
    .object({ email: EmailAddress, password: z.string().min(1).max(PASSWORD_MAX_LENGTH) })
    .meta({ id: 'ConsoleSignInRequest' }),
  responses: { 204: null, 401: Problem, 422: Problem, 429: Problem },
});

export const completeConsoleSignIn = defineRoute({
  operationId: 'completeConsoleSignIn',
  surface: 'platform',
  method: 'POST',
  path: '/platform/v1/session/code',
  summary: 'Give the second factor',
  tags,
  body: CodeRequest,
  responses: { 200: ConsoleSession, 401: Problem, 422: Problem, 429: Problem },
});

export const getConsoleSignInProvider = defineRoute({
  operationId: 'getConsoleSignInProvider',
  surface: 'platform',
  method: 'GET',
  path: '/platform/v1/session/external',
  summary: 'Get the single sign-on provider',
  tags,
  responses: { 200: Provider.meta({ id: 'ConsoleSignInProvider' }) },
});

export const startConsoleExternalSignIn = defineRoute({
  operationId: 'startConsoleExternalSignIn',
  surface: 'platform',
  method: 'POST',
  path: '/platform/v1/session/external/start',
  summary: 'Begin single sign-on',
  tags,
  responses: {
    200: z.object({ redirectUrl: z.string() }).meta({ id: 'ConsoleExternalSignIn' }),
    404: Problem,
    503: Problem,
  },
});

export const completeConsoleExternalSignIn = defineRoute({
  operationId: 'completeConsoleExternalSignIn',
  surface: 'platform',
  method: 'POST',
  path: '/platform/v1/session/external/complete',
  summary: 'Finish single sign-on',
  description:
    'Only for an account already linked to the provider; it never makes one. The code of the ' +
    'second factor comes next, as after a password.',
  tags,
  body: z
    .object({ code: z.string().min(1).max(4096), state: z.string().min(1).max(200) })
    .meta({ id: 'CompleteConsoleExternalSignInRequest' }),
  responses: { 204: null, 401: Problem, 404: Problem, 422: Problem, 429: Problem, 503: Problem },
});

export const getConsoleSession = defineRoute({
  operationId: 'getConsoleSession',
  surface: 'platform',
  method: 'GET',
  path: '/platform/v1/session',
  summary: 'Get who is signed in',
  tags,
  responses: { 200: ConsoleSession, 401: Problem },
});

export const signOutOfConsole = defineRoute({
  operationId: 'signOutOfConsole',
  surface: 'platform',
  method: 'DELETE',
  path: '/platform/v1/session',
  summary: 'Sign out',
  tags,
  responses: { 204: null },
});

export const CONSOLE_ACCOUNT_ROUTES = Object.freeze([
  signInToConsole,
  completeConsoleSignIn,
  getConsoleSignInProvider,
  startConsoleExternalSignIn,
  completeConsoleExternalSignIn,
  getConsoleSession,
  signOutOfConsole,
] as const);
