// The Auth API's HTTP layer over the in-memory test bed: statuses, the cookie, and the mapping of
// use-case results to contract bodies. The same flows against PostgreSQL, Valkey and the worker are
// in identity.int.test.ts.
import { Writable } from 'node:stream';

import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { AUTH_ROUTES } from '@sb/contracts';
import { createUuidV7Generator, type Uuid } from '@sb/core';
import { afterEach, describe, expect, it } from 'vitest';

import { loadApiEnv } from '../../../env.ts';
import { EndpointInterceptor } from '../../../runtime/http/endpoint.ts';
import {
  createFastifyAdapter,
  initHttpApp,
  NEST_HTTP_OPTIONS,
} from '../../../runtime/http/http-app.ts';
import { ProblemFilter } from '../../../runtime/http/problem-filter.ts';
import { createLogger } from '../../../runtime/logging/logger.ts';
import { RuntimeModule } from '../../../runtime/runtime.module.ts';
import { CLOCK } from '../../../runtime/tokens.ts';
import { createIdentityUseCases } from '../application/use-cases.ts';
import { IDENTITY_USE_CASES } from '../identity.tokens.ts';
import { identityTestbed, type IdentityTestbed } from '../test-support/testbed.ts';
import { AccountEmailProcessor } from './account-email.processor.ts';
import { AuthController } from './auth.controller.ts';

import { BROWSER_HEADERS } from '../../../../test/browser.ts';

const env = loadApiEnv({ overrides: { APP_ENV: 'test' } });
const logger = createLogger({
  service: 'api',
  level: 'silent',
  environment: 'test',
  version: '0',
  destination: new Writable({
    write: (_chunk, _encoding, callback) => {
      callback();
    },
  }),
});

const running: NestFastifyApplication[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((app) => app.close()));
});

interface Harness {
  readonly bed: IdentityTestbed;
  readonly app: NestFastifyApplication;
  readonly processor: AccountEmailProcessor;
}

async function start(): Promise<Harness> {
  const bed = identityTestbed();
  const moduleRef = await Test.createTestingModule({
    imports: [RuntimeModule.forRoot(env, logger)],
    controllers: [AuthController],
    providers: [
      { provide: IDENTITY_USE_CASES, useValue: createIdentityUseCases(bed.deps) },
      { provide: APP_FILTER, useClass: ProblemFilter },
      { provide: APP_INTERCEPTOR, useClass: EndpointInterceptor },
      AccountEmailProcessor,
    ],
  })
    .overrideProvider(CLOCK)
    .useValue(bed.clock)
    .compile();
  const ids = createUuidV7Generator();
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- Nest declares its options as a class; an object literal is its documented form
  const app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(ids), {
    ...NEST_HTTP_OPTIONS,
    logger: false,
  });
  await initHttpApp(app, { env, logger, ids, contracts: AUTH_ROUTES });
  running.push(app);
  return { bed, app, processor: app.get(AccountEmailProcessor) };
}

const account = { email: 'ada@example.com', password: 'correct horse battery', name: 'Ada' };

interface Answer {
  readonly status: number;
  readonly body: unknown;
  readonly cookie: string | undefined;
  readonly retryAfter: string | undefined;
}

async function call(
  app: NestFastifyApplication,
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  options: { body?: object; cookie?: string } = {},
): Promise<Answer> {
  const response = await app.inject({
    method,
    url,
    ...(options.body === undefined ? {} : { payload: options.body }),
    headers: {
      ...BROWSER_HEADERS,
      ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
    },
  });
  const setCookie = response.headers['set-cookie'];
  const retryAfter = response.headers['retry-after'];
  return {
    status: response.statusCode,
    body: response.body === '' ? undefined : (JSON.parse(response.body) as unknown),
    cookie: typeof setCookie === 'string' ? setCookie : undefined,
    retryAfter: typeof retryAfter === 'string' ? retryAfter : undefined,
  };
}

/** Lets the worker's processor handle the newest requested email; returns its link token. */
async function deliver({ bed, processor }: Harness): Promise<string> {
  const request = bed.emailRequests.at(-1);
  if (request === undefined) throw new Error('no email requested');
  await processor.process({ kind: request.kind, userId: request.userId });
  return bed.sentEmails.at(-1)?.link.split('#token=')[1] ?? '';
}

function cookiePair(answer: Answer): string {
  return (answer.cookie ?? '').split(';')[0] ?? '';
}

async function signedIn(harness: Harness): Promise<string> {
  await call(harness.app, 'POST', '/auth/v1/signup', { body: account });
  return cookiePair(await call(harness.app, 'POST', '/auth/v1/login', { body: account }));
}

describe('the Auth API over HTTP', () => {
  it('signs up and verifies the email, answering 202 and 204 without bodies', async () => {
    const harness = await start();

    const signUp = await call(harness.app, 'POST', '/auth/v1/signup', { body: account });
    const token = await deliver(harness);
    const verify = await call(harness.app, 'POST', '/auth/v1/verify-email', { body: { token } });
    const resend = await call(harness.app, 'POST', '/auth/v1/verify-email/resend', {
      body: { email: account.email },
    });

    expect([signUp.status, verify.status, resend.status]).toEqual([202, 204, 202]);
    expect([signUp.body, verify.body, resend.body]).toEqual([undefined, undefined, undefined]);
  });

  it('refuses a short password by contract and a breached one by policy', async () => {
    const { app } = await start();

    const short = await call(app, 'POST', '/auth/v1/signup', {
      body: { ...account, password: 'short' },
    });
    const breached = await call(app, 'POST', '/auth/v1/signup', {
      body: { ...account, password: 'password1234' },
    });

    expect(short).toMatchObject({ status: 422, body: { errors: [{ path: 'password' }] } });
    expect(breached).toMatchObject({
      status: 422,
      body: { errors: [{ path: 'password', code: 'breached_password' }] },
    });
  });

  it('signs in with the session in a cookie only, and lists it', async () => {
    const harness = await start();
    await call(harness.app, 'POST', '/auth/v1/signup', { body: account });

    const signIn = await call(harness.app, 'POST', '/auth/v1/login', {
      body: account,
      cookie: '__Host-sb_session=stale',
    });

    expect(signIn.status).toBe(200);
    expect(signIn.cookie).toMatch(/^__Host-sb_session=token-1; Path=\/; Max-Age=2592000; /);
    expect(JSON.stringify(signIn.body)).not.toContain('token-1');
    expect(signIn.body).toMatchObject({
      user: { id: expect.stringMatching(/^usr_/) as unknown, emailVerified: false },
      session: {
        id: expect.stringMatching(/^ses_/) as unknown,
        expiresAt: '2026-12-22T10:00:00.000Z',
      },
    });
    const sessions = await call(harness.app, 'GET', '/auth/v1/sessions', {
      cookie: '__Host-sb_session=token-1',
    });
    expect(sessions).toMatchObject({
      status: 200,
      body: { data: [{ current: true, userAgent: 'lightMyRequest' }], page: { hasMore: false } },
    });
  });

  it('answers 401 without a session and 404 for a session that is not the caller’s', async () => {
    const harness = await start();
    const cookie = await signedIn(harness);

    const anonymous = await call(harness.app, 'GET', '/auth/v1/sessions');
    const unknown = await call(
      harness.app,
      'DELETE',
      '/auth/v1/sessions/ses_01h455vb4pex5vsknk084sn02q',
      { cookie },
    );
    const malformed = await call(harness.app, 'DELETE', '/auth/v1/sessions/nonsense', { cookie });

    expect(anonymous).toMatchObject({ status: 401, body: { code: 'unauthenticated' } });
    expect(unknown).toMatchObject({ status: 404, body: { code: 'not_found' } });
    expect(malformed.status).toBe(404);
  });

  it('clears the cookie when the current session is revoked or signed out', async () => {
    const harness = await start();
    const cookie = await signedIn(harness);
    const other = cookiePair(await call(harness.app, 'POST', '/auth/v1/login', { body: account }));
    const listed = await call(harness.app, 'GET', '/auth/v1/sessions', { cookie });
    const current = (listed.body as { data: { id: string; current: boolean }[] }).data.find(
      (session) => session.current,
    );

    const others = await call(harness.app, 'DELETE', '/auth/v1/sessions', { cookie });
    const revoked = await call(harness.app, 'DELETE', `/auth/v1/sessions/${current?.id ?? ''}`, {
      cookie,
    });
    const signOut = await call(harness.app, 'POST', '/auth/v1/logout', { cookie: other });

    expect(others).toMatchObject({ status: 204, cookie: undefined });
    expect(revoked.status).toBe(204);
    expect(revoked.cookie).toContain('Max-Age=0');
    expect(signOut.status).toBe(204);
    expect(signOut.cookie).toContain('Max-Age=0');
  });

  it('resets the password through the emailed link', async () => {
    const harness = await start();
    await call(harness.app, 'POST', '/auth/v1/signup', { body: account });

    const forgot = await call(harness.app, 'POST', '/auth/v1/password/forgot', {
      body: { email: account.email },
    });
    const token = await deliver(harness);
    const reset = await call(harness.app, 'POST', '/auth/v1/password/reset', {
      body: { token, password: 'a brand new password' },
    });

    expect([forgot.status, reset.status]).toEqual([202, 204]);
    const user = [...harness.bed.store.users.values()][0];
    expect(user?.passwordHash).toBe('fake:a brand new password');
  });

  it('answers 429 with Retry-After once the limit is reached', async () => {
    const { app } = await start();
    const answers: Answer[] = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      answers.push(
        await call(app, 'POST', '/auth/v1/password/forgot', { body: { email: account.email } }),
      );
    }

    expect(answers.map((answer) => answer.status)).toEqual([202, 202, 202, 202, 202, 429]);
    expect(answers[5]).toMatchObject({ retryAfter: '60', body: { code: 'rate_limited' } });
  });
});

describe('AccountEmailProcessor', () => {
  it('reports whether the email was sent', async () => {
    const { processor } = await start();
    const userId = '0190f8a4-3b2c-7d6e-8f00-123456789abc' as Uuid;

    await expect(processor.process({ kind: 'verify_email', userId })).resolves.toEqual({
      outcome: 'skipped',
    });
  });
});
