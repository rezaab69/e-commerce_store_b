// The Auth API end to end (P1-WP1 Verify): HTTP into the API, PostgreSQL and Valkey in
// containers, account emails through the `email` queue to a real worker, whose email provider
// records instead of sending. Sign up, verify, sign in, reset the password, and the limits.
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';

import type { INestApplicationContext } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { createUuidV7Generator } from '@sb/core';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { AppModule } from '../../app.module.ts';
import { loadApiEnv } from '../../env.ts';
import type { EmailMessage, EmailProvider } from '../../runtime/email/email.ts';
import { createHttpApp } from '../../runtime/http/http-app.ts';
import { createLogger } from '../../runtime/logging/logger.ts';
import { EMAIL_PROVIDER } from '../../runtime/tokens.ts';
import { WorkerModule } from '../../worker.module.ts';

const { database, valkeyUrl } = inject('testServices');
const env = loadApiEnv({
  overrides: { APP_ENV: 'test', DATABASE_URL: database.runtime, VALKEY_URL: valkeyUrl },
});
const logger = createLogger({
  service: 'api',
  level: 'silent',
  environment: env.APP_ENV,
  version: '0',
  destination: new Writable({
    write: (_chunk, _encoding, callback) => {
      callback();
    },
  }),
});

const sent: EmailMessage[] = [];
const recorder: EmailProvider = {
  send: (message) => {
    sent.push(message);
    return Promise.resolve();
  },
  close: () => undefined,
};

let api: NestFastifyApplication;
let worker: INestApplicationContext;
let url: string;
let valkey: Redis;
let db: Pool;

beforeAll(async () => {
  api = await createHttpApp(AppModule.forRoot(env, logger), {
    env,
    logger,
    ids: createUuidV7Generator(),
  });
  await api.listen({ host: '127.0.0.1', port: 0 });
  url = (await api.getUrl()).replace('[::1]', '127.0.0.1');
  const workerModule = await Test.createTestingModule({
    imports: [WorkerModule.forRoot(env, logger)],
  })
    .overrideProvider(EMAIL_PROVIDER)
    .useValue(recorder)
    .compile();
  worker = await workerModule.init();
  valkey = new Redis(valkeyUrl);
  db = new Pool({ connectionString: database.runtime });
});

afterAll(async () => {
  await Promise.all([api.close(), worker.close()]);
  valkey.disconnect();
  await db.end();
});

beforeEach(async () => {
  // Every request comes from 127.0.0.1: each test starts with fresh attempt counters.
  const keys = await valkey.keys('ratelimit:auth:*');
  if (keys.length > 0) await valkey.del(...keys);
});

function post(path: string, body: unknown, cookie?: string): Promise<Response> {
  return fetch(`${url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie === undefined ? {} : { cookie }) },
    body: JSON.stringify(body),
  });
}

function withSession(path: string, cookie: string, method = 'GET'): Promise<Response> {
  return fetch(`${url}${path}`, { method, headers: { cookie } });
}

/** The `name=value` of the session cookie a response sets. */
function sessionOf(response: Response): string {
  const header = response.headers.get('set-cookie') ?? '';
  return header.split(';')[0] ?? '';
}

/** Waits until the worker has sent an email to `to` with `subject`, and returns it. */
async function emailTo(to: string, subject: string): Promise<EmailMessage> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const message = sent.findLast((email) => email.to === to && email.subject === subject);
    if (message !== undefined) return message;
    await sleep(50);
  }
  throw new Error(`no "${subject}" email reached ${to}`);
}

/** The token in the link of the newest such email. */
async function emailedToken(to: string, subject: string): Promise<string> {
  const message = await emailTo(to, subject);
  const token = /#token=([A-Za-z0-9_%-]+)/.exec(message.text)?.[1];
  if (token === undefined) throw new Error(`the "${subject}" email has no link`);
  return decodeURIComponent(token);
}

function newAccount(): { email: string; password: string; name: string } {
  return {
    email: `merchant-${randomUUID()}@example.com`,
    password: 'correct horse battery',
    name: 'Ada',
  };
}

describe('the Auth API with its services', () => {
  it('signs up, verifies the email once, signs in and lists the session', async () => {
    const account = newAccount();

    const signUp = await post('/auth/v1/signup', account);
    expect(signUp.status).toBe(202);
    const token = await emailedToken(account.email, 'Verify your email address');

    expect((await post('/auth/v1/verify-email', { token })).status).toBe(204);
    const replay = await post('/auth/v1/verify-email', { token });
    expect(replay.status).toBe(422);
    await expect(replay.json()).resolves.toMatchObject({
      errors: [{ path: 'token', code: 'invalid_token' }],
    });

    const signIn = await post('/auth/v1/login', account);
    expect(signIn.status).toBe(200);
    expect(signIn.headers.get('set-cookie')).toMatch(
      /^__Host-sb_session=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax$/,
    );
    await expect(signIn.json()).resolves.toMatchObject({
      user: { email: account.email, name: 'Ada', locale: 'en', emailVerified: true },
      session: { id: expect.stringMatching(/^ses_/) as unknown },
    });

    const sessions = await withSession('/auth/v1/sessions', sessionOf(signIn));
    expect(sessions.status).toBe(200);
    await expect(sessions.json()).resolves.toMatchObject({
      data: [{ current: true, ip: '127.0.0.1' }],
      page: { nextCursor: null, hasMore: false },
    });
  });

  it('stores only hashes of the tokens it hands out', async () => {
    const account = newAccount();
    await post('/auth/v1/signup', account);
    const emailed = await emailedToken(account.email, 'Verify your email address');
    const signIn = await post('/auth/v1/login', account);
    const cookieToken = sessionOf(signIn).split('=')[1] ?? '';

    const { rows } = await db.query<{ hashes: string[] }>(
      `select array[s.token_hash, t.token_hash] as hashes
         from platform.users u
         join platform.sessions s on s.user_id = u.id
         join platform.auth_tokens t on t.user_id = u.id
        where u.email = $1`,
      [account.email],
    );

    expect(rows).toHaveLength(1);
    for (const hash of rows[0]?.hashes ?? []) {
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
      expect([emailed, cookieToken]).not.toContain(hash);
    }
  });

  it('answers a taken email as a new one, and tells its owner by email', async () => {
    const account = newAccount();
    await post('/auth/v1/signup', account);

    const again = await post('/auth/v1/signup', { ...account, password: 'another long password' });

    expect(again.status).toBe(202);
    await emailTo(account.email, 'Verify your email address');
    await emailTo(account.email, 'You already have an account');
  });

  it('gives an unknown email and a wrong password the same answer', async () => {
    const account = newAccount();
    await post('/auth/v1/signup', account);

    const unknown = await post('/auth/v1/login', { ...account, email: 'nobody@example.com' });
    const wrong = await post('/auth/v1/login', { ...account, password: 'not the password' });

    expect([unknown.status, wrong.status]).toEqual([401, 401]);
    const [unknownBody, wrongBody] = (await Promise.all([unknown.json(), wrong.json()])) as {
      detail: string;
      code: string;
    }[];
    expect(unknownBody?.detail).toBe(wrongBody?.detail);
    expect(unknownBody?.code).toBe('unauthenticated');
  });

  it('resets the password once with the emailed link, ending every session', async () => {
    const account = newAccount();
    await post('/auth/v1/signup', account);
    const before = sessionOf(await post('/auth/v1/login', account));

    expect((await post('/auth/v1/password/forgot', { email: account.email })).status).toBe(202);
    const token = await emailedToken(account.email, 'Reset your password');
    const password = 'a brand new password';
    const [first, second] = await Promise.all([
      post('/auth/v1/password/reset', { token, password }),
      post('/auth/v1/password/reset', { token, password }),
    ]);

    expect([first.status, second.status].sort()).toEqual([204, 422]);
    expect((await withSession('/auth/v1/sessions', before)).status).toBe(401);
    expect((await post('/auth/v1/login', account)).status).toBe(401);
    expect((await post('/auth/v1/login', { ...account, password })).status).toBe(200);
  });

  it('answers a reset request for an unknown address as for a known one', async () => {
    const response = await post('/auth/v1/password/forgot', { email: 'nobody@example.com' });

    expect(response.status).toBe(202);
    expect(await response.text()).toBe('');
  });

  it('ends the session at sign-out, and revoked sessions no longer work', async () => {
    const account = newAccount();
    await post('/auth/v1/signup', account);
    const first = sessionOf(await post('/auth/v1/login', account));
    const second = sessionOf(await post('/auth/v1/login', account));

    expect((await withSession('/auth/v1/sessions', first, 'DELETE')).status).toBe(204);
    expect((await withSession('/auth/v1/sessions', second)).status).toBe(401);
    const signOut = await post('/auth/v1/logout', {}, first);
    expect(signOut.status).toBe(204);
    expect(signOut.headers.get('set-cookie')).toContain('Max-Age=0');
    expect((await withSession('/auth/v1/sessions', first)).status).toBe(401);
  });

  it('refuses the sixth sign-in attempt in a minute from one IP, saying when to retry', async () => {
    const statuses: number[] = [];
    let limited: Response | undefined;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const response = await post('/auth/v1/login', {
        email: `guess-${String(attempt)}@example.com`,
        password: 'not the password',
      });
      statuses.push(response.status);
      limited = response;
    }

    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    expect(Number(limited?.headers.get('retry-after'))).toBeGreaterThan(0);
    await expect(limited?.json()).resolves.toMatchObject({ code: 'rate_limited' });
  });
});
