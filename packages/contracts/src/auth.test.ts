import { describe, expect, it } from 'vitest';

import { AUTH_ROUTES, NewPassword, SESSION_COOKIE, SignInRequest, SignUpRequest } from './auth.ts';
import { ROUTE_CONTRACTS } from './routes.ts';

describe('the Auth API', () => {
  it('has the routes of API design §10.1, all registered', () => {
    expect(AUTH_ROUTES.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'POST /auth/v1/support-session',
      'POST /auth/v1/signup',
      'POST /auth/v1/verify-email',
      'POST /auth/v1/verify-email/resend',
      'POST /auth/v1/login',
      'POST /auth/v1/logout',
      'POST /auth/v1/password/forgot',
      'POST /auth/v1/password/reset',
      'GET /auth/v1/sessions',
      'DELETE /auth/v1/sessions/{sessionId}',
      'DELETE /auth/v1/sessions',
      'POST /auth/v1/mfa/challenge',
      'POST /auth/v1/reauthenticate',
      'POST /auth/v1/passkeys/challenge',
      'POST /auth/v1/passkeys/sign-in',
      'POST /auth/v1/passkeys/options',
      'POST /auth/v1/passkeys',
      'DELETE /auth/v1/passkeys/{passkeyId}',
      'GET /auth/v1/security',
      'POST /auth/v1/mfa/enroll',
      'POST /auth/v1/mfa/verify',
      'DELETE /auth/v1/mfa',
      'POST /auth/v1/mfa/recovery-codes',
      'GET /auth/v1/sign-ins',
      'GET /auth/v1/external',
      'POST /auth/v1/external/start',
      'POST /auth/v1/external/complete',
      'DELETE /auth/v1/external-accounts/{externalAccountId}',
      'GET /auth/v1/preferences',
      'PATCH /auth/v1/preferences',
      'POST /auth/v1/preferences/stop-tips',
    ]);
    expect(ROUTE_CONTRACTS).toEqual(expect.arrayContaining([...AUTH_ROUTES]));
  });

  it('answers every request that names an email without saying whether it has an account', () => {
    const accepted = AUTH_ROUTES.filter((route) => route.successStatus === 202);

    expect(accepted.map((route) => route.operationId)).toEqual([
      'signUp',
      'resendVerificationEmail',
      'requestPasswordReset',
    ]);
    for (const route of accepted) expect(route.responses).not.toHaveProperty('409');
  });

  it('uses a __Host- cookie, which browsers bind to the exact host over HTTPS', () => {
    expect(SESSION_COOKIE.startsWith('__Host-')).toBe(true);
  });

  it('asks for at least 10 characters and at most 256 in a new password', () => {
    expect(NewPassword.safeParse('a'.repeat(9)).success).toBe(false);
    expect(NewPassword.safeParse('a'.repeat(10)).success).toBe(true);
    expect(NewPassword.safeParse('a'.repeat(257)).success).toBe(false);
  });

  it('accepts a sign-up without a locale and refuses a malformed one', () => {
    const base = { email: 'ada@example.com', password: 'correct horse battery', name: 'Ada' };

    expect(SignUpRequest.safeParse(base).success).toBe(true);
    expect(SignUpRequest.safeParse({ ...base, locale: 'pt-BR' }).success).toBe(true);
    expect(SignUpRequest.safeParse({ ...base, locale: 'en_US!' }).success).toBe(false);
    expect(SignUpRequest.safeParse({ ...base, email: 'not an email' }).success).toBe(false);
  });

  it('takes the bot challenge as an optional field of sign-in', () => {
    const credentials = { email: 'ada@example.com', password: 'x' };

    expect(SignInRequest.safeParse(credentials).success).toBe(true);
    expect(SignInRequest.safeParse({ ...credentials, challengeToken: 't' }).success).toBe(true);
  });
});
