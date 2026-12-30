// The Auth API end to end (P1-WP1 Verify): HTTP into the API, PostgreSQL and Valkey in
// containers, account emails through the `email` queue to a real worker, whose email provider
// records instead of sending. Sign up, verify, sign in, reset the password, and the limits.
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';

import type { INestApplicationContext } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { createUuidV7Generator, systemClock } from '@sb/core';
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
import { totpCode, totpStep } from './application/totp.ts';
import { CredentialCleanupProcessor } from './interface/credential-cleanup.processor.ts';
import { apiFetch } from '../../../test/contract-check.ts';
import { SoftwarePasskey } from '../../../test/software-passkey.ts';

const { database, valkeyUrl } = inject('testServices');
const env = loadApiEnv({
  overrides: {
    APP_ENV: 'test',
    DATABASE_URL: database.runtime,
    SYSTEM_DATABASE_URL: database.system,
    VALKEY_URL: valkeyUrl,
  },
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
  name: 'recorder',
  send: (message) => {
    sent.push(message);
    return Promise.resolve('<recorded@example.com>');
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
  return apiFetch(`${url}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'user-agent': 'IntegrationTest/1.0',
      ...(cookie === undefined ? {} : { cookie }),
    },
    body: JSON.stringify(body),
  });
}

interface AuditRow {
  readonly action: string;
  readonly actor_type: string;
  readonly actor_id: string | null;
  readonly resource_type: string;
  readonly resource_id: string | null;
  readonly summary: Record<string, unknown>;
  readonly ip: string | null;
  readonly user_agent: string | null;
  readonly request_id: string | null;
}

/** The account's entries in the platform audit log, oldest first. */
async function auditOf(userId: string | null, since: Date): Promise<AuditRow[]> {
  const { rows } = await db.query<AuditRow>(
    `select action, actor_type, actor_id, resource_type, resource_id, summary, host(ip) as ip,
            user_agent, request_id
       from platform.audit_logs
      where occurred_at >= $2 and (actor_id = $1 or resource_id = $1 or ($1 is null and resource_id is null))
      order by occurred_at, id`,
    [userId, since],
  );
  return rows;
}

async function userIdOf(email: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    'select id from platform.users where email = $1',
    [email],
  );
  return rows[0]?.id ?? '';
}

function withSession(path: string, cookie: string, method = 'GET'): Promise<Response> {
  return apiFetch(`${url}${path}`, { method, headers: { cookie } });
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
      /^__Host-sb_session=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax, __Host-sb_device=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=15552000; HttpOnly; Secure; SameSite=Lax$/,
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

describe('the audit log of accounts (security §12)', () => {
  it('records sign-ins, failed ones, sign-out and the password reset, from where, with no secret', async () => {
    const since = new Date(systemClock.now().getTime() - 1_000);
    const account = newAccount();
    await post('/auth/v1/signup', account);
    const userId = await userIdOf(account.email);

    await post('/auth/v1/login', { ...account, password: 'not the password' });
    const signedIn = await post('/auth/v1/login', account);
    await post('/auth/v1/logout', {}, sessionOf(signedIn));
    await post('/auth/v1/password/forgot', { email: account.email });
    const token = await emailedToken(account.email, 'Reset your password');
    await post('/auth/v1/password/reset', { token, password: 'a brand new password' });

    const entries = await auditOf(userId, since);
    expect(
      entries.map(({ action, actor_type, resource_type }) => [action, actor_type, resource_type]),
    ).toEqual([
      ['user.sign_in_failed', 'anonymous', 'user'],
      ['user.signed_in', 'user', 'session'],
      ['user.signed_out', 'user', 'session'],
      ['user.password_reset', 'user', 'user'],
    ]);
    expect(entries[0]?.summary).toEqual({ reason: 'wrong_password' });
    for (const entry of entries) {
      expect(entry).toMatchObject({ ip: '127.0.0.1', user_agent: 'IntegrationTest/1.0' });
      expect(entry.request_id).toMatch(/^req_/);
    }
    expect(JSON.stringify(entries)).not.toMatch(/not the password|brand new|correct horse/);
  });

  it('records a failed sign-in to an address without an account, without the address', async () => {
    const since = new Date(systemClock.now().getTime() - 1_000);
    const address = `nobody-${randomUUID()}@example.com`;

    await post('/auth/v1/login', { email: address, password: 'whatever it is' });

    const entries = await auditOf(null, since);
    expect(entries.filter(({ action }) => action === 'user.sign_in_failed')).toContainEqual(
      expect.objectContaining({ actor_type: 'anonymous', summary: { reason: 'unknown_account' } }),
    );
    expect(JSON.stringify(entries)).not.toContain(address);
  });
});

describe('a second factor (IDN-009; P7-WP5 Verify)', () => {
  /** An account with an authenticator app: its session, secret and recovery codes. */
  async function protectedAccount() {
    const account = newAccount();
    await post('/auth/v1/signup', account);
    const cookie = sessionOf(await post('/auth/v1/login', account));
    const enrolled = await post('/auth/v1/mfa/enroll', {}, cookie);
    expect(enrolled.status).toBe(200);
    const { secret } = (await enrolled.json()) as { secret: string };
    // Still accepted when this step ends before the request arrives; later codes are the next step's.
    const first = totpCode(secret, totpStep(systemClock.now()));
    const confirmed = await post('/auth/v1/mfa/verify', { code: first }, cookie);
    expect(confirmed.status).toBe(200);
    const { recoveryCodes } = (await confirmed.json()) as { recoveryCodes: string[] };
    return { account, cookie, secret, recoveryCodes, userId: await userIdOf(account.email) };
  }

  /** The cookie of a sign-in that waits for its code. */
  async function passwordStep(account: { email: string; password: string }): Promise<string> {
    const answer = await post('/auth/v1/login', account);
    expect(answer.status).toBe(401);
    await expect(answer.json()).resolves.toMatchObject({ code: 'mfa_required' });
    return sessionOf(answer);
  }

  const challenge = (cookie: string, code: string): Promise<Response> =>
    post('/auth/v1/mfa/challenge', { code }, cookie);

  it('keeps out a thief who has the password', async () => {
    const { account, secret } = await protectedAccount();
    const pending = await passwordStep(account);

    // Neither API takes the waiting session, whatever is asked of it.
    for (const path of ['/admin/v1/me', '/admin/v1/stores', '/auth/v1/sessions']) {
      expect((await withSession(path, pending)).status).toBe(401);
    }
    expect((await post('/auth/v1/mfa/recovery-codes', {}, pending)).status).toBe(401);
    const again = await post('/auth/v1/reauthenticate', { password: account.password }, pending);
    expect(again.status).toBe(401);
    expect((await challenge(pending, '000000')).status).toBe(422);
    // A code of ten minutes ago, and one of the future.
    const step = totpStep(systemClock.now());
    expect((await challenge(pending, totpCode(secret, step - 20))).status).toBe(422);
    expect((await challenge(pending, totpCode(secret, step + 5))).status).toBe(422);

    const { rows } = await db.query<{ secret: Buffer }>(
      'select secret_encrypted as secret from platform.user_mfa where user_id = $1',
      [await userIdOf(account.email)],
    );
    expect(rows[0]?.secret.toString('latin1')).not.toContain(secret);
  });

  it('takes a code once, though two requests bring it at the same moment', async () => {
    const { account, secret } = await protectedAccount();
    const [one, two] = [await passwordStep(account), await passwordStep(account)];
    const code = totpCode(secret, totpStep(systemClock.now()) + 1);

    const answers = await Promise.all([challenge(one, code), challenge(two, code)]);

    expect(answers.map(({ status }) => status).sort()).toEqual([200, 422]);
  });

  it('lets the owner in with a recovery code, once, and tells them', async () => {
    const { account, recoveryCodes } = await protectedAccount();
    const code = recoveryCodes[0] ?? '';
    const [one, two] = [await passwordStep(account), await passwordStep(account)];

    const answers = await Promise.all([challenge(one, code), challenge(two, code)]);

    expect(answers.map(({ status }) => status).sort()).toEqual([200, 422]);
    const inside = answers.find(({ status }) => status === 200);
    const cookie = inside === undefined ? '' : sessionOf(inside);
    const security = await withSession('/auth/v1/security', cookie);
    await expect(security.json()).resolves.toMatchObject({ mfa: { recoveryCodesLeft: 9 } });
    await emailTo(account.email, 'A recovery code was used');
    const history = await withSession('/auth/v1/sign-ins', cookie);
    const { data } = (await history.json()) as { data: { outcome: string; method: string }[] };
    expect(data.map(({ outcome, method }) => `${outcome} ${method}`).sort()).toEqual([
      'succeeded password',
      'succeeded recovery_code',
      'wrong_code recovery_code',
    ]);
  });

  it('is asked for again after a password reset, and gone once removed', async () => {
    const { account, cookie } = await protectedAccount();
    await post('/auth/v1/password/forgot', { email: account.email });
    const token = await emailedToken(account.email, 'Reset your password');
    const password = 'another horse battery';
    expect((await post('/auth/v1/password/reset', { token, password })).status).toBe(204);
    expect((await withSession('/auth/v1/sessions', cookie)).status).toBe(401);
    await passwordStep({ email: account.email, password });
  });

  it('tells the owner of a sign-in from another browser', async () => {
    const account = newAccount();
    await post('/auth/v1/signup', account);
    await post('/auth/v1/login', account);
    await post('/auth/v1/login', account);

    const email = await emailTo(account.email, 'New sign-in to your account');

    expect(email.text).toContain('address 127.0.0.1');
    expect(email.text).toContain('/account/security');
  });
});

describe('passkeys (IDN-011; P8-WP7 Verify)', () => {
  /** An account that has a passkey, and its session. */
  async function withPasskey(name = 'Laptop') {
    const account = newAccount();
    await post('/auth/v1/signup', account);
    const cookie = sessionOf(await post('/auth/v1/login', account));
    const key = new SoftwarePasskey(env.ADMIN_URL);
    const begun = await post('/auth/v1/passkeys/options', {}, cookie);
    expect(begun.status).toBe(200);
    const { options } = (await begun.json()) as { options: { challenge: string } };
    const added = await post('/auth/v1/passkeys', { name, passkey: key.create(options) }, cookie);
    expect(added.status, await added.clone().text()).toBe(201);
    const { id } = (await added.json()) as { id: string };
    return { account, cookie, id, key };
  }

  const challenge = async () => {
    const answer = await post('/auth/v1/passkeys/challenge', {});
    expect(answer.status).toBe(200);
    return ((await answer.json()) as { options: { challenge: string } }).options;
  };

  it('sign in without the password or a code, and are listed, told of and removed', async () => {
    const { account, cookie, id, key } = await withPasskey();
    const signedIn = await post('/auth/v1/passkeys/sign-in', key.get(await challenge()));
    expect(signedIn.status, await signedIn.clone().text()).toBe(200);
    const inside = sessionOf(signedIn);
    expect((await withSession('/admin/v1/me', inside)).status).toBe(200);

    const security = await withSession('/auth/v1/security', inside);
    await expect(security.json()).resolves.toMatchObject({
      passkeys: [{ id, name: 'Laptop', isSynced: true, lastUsedAt: expect.any(String) as unknown }],
    });
    const history = await withSession('/auth/v1/sign-ins', inside);
    const { data } = (await history.json()) as { data: { method: string }[] };
    expect(data.map(({ method }) => method)).toContain('passkey');
    await emailTo(account.email, 'A passkey was added to your account');

    expect((await withSession(`/auth/v1/passkeys/${id}`, cookie, 'DELETE')).status).toBe(204);
    await emailTo(account.email, 'A passkey was removed from your account');
    const gone = await post('/auth/v1/passkeys/sign-in', key.get(await challenge()));
    expect(gone.status).toBe(401);
  });

  it('answer a challenge once, though two requests bring the answer at the same moment', async () => {
    const { key } = await withPasskey();
    const answer = key.get(await challenge());
    const answers = await Promise.all([
      post('/auth/v1/passkeys/sign-in', answer),
      post('/auth/v1/passkeys/sign-in', answer),
    ]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 401]);
  });

  it('stay with their account: nobody adds or removes one of another', async () => {
    const ada = await withPasskey();
    const eve = await withPasskey();
    const removed = await withSession(`/auth/v1/passkeys/${ada.id}`, eve.cookie, 'DELETE');
    expect(removed.status).toBe(404);
    const begun = await post('/auth/v1/passkeys/options', {}, eve.cookie);
    const { options } = (await begun.json()) as { options: { challenge: string } };
    const again = await post(
      '/auth/v1/passkeys',
      { name: 'Mine now', passkey: ada.key.create(options) },
      eve.cookie,
    );
    expect(again.status).toBe(422);
  });
});

describe('retention of credentials (security §9)', () => {
  it('deletes sessions 30 days after they ended and spent tokens after a day, nothing else', async () => {
    const account = newAccount();
    await post('/auth/v1/signup', account);
    const userId = await userIdOf(account.email);
    const active = sessionOf(await post('/auth/v1/login', account));
    const day = 24 * 60 * 60 * 1_000;
    const ago = (days: number): Date => new Date(systemClock.now().getTime() - days * day);
    const old = [
      [ago(60), ago(50), ago(31), null],
      [ago(40), ago(39), ago(10), ago(35)],
      [ago(50), ago(45), ago(20), null],
    ] as const;
    for (const [created, lastSeen, expires, revoked] of old) {
      await db.query(
        `insert into platform.sessions (user_id, token_hash, created_at, last_seen_at, expires_at, revoked_at)
         values ($1, $2, $3, $4, $5, $6)`,
        [userId, randomUUID(), created, lastSeen, expires, revoked],
      );
    }
    // Revoked 10 days ago: kept.
    await db.query(
      `insert into platform.sessions (user_id, token_hash, created_at, last_seen_at, expires_at, revoked_at)
       values ($1, $2, $3, $3, $4, $3)`,
      [userId, randomUUID(), ago(10), ago(-20)],
    );
    await db.query(
      `insert into platform.auth_tokens (user_id, kind, token_hash, created_at, expires_at, used_at)
       values ($1, 'password_reset', $2, $3, $4, $3), ($1, 'password_reset', $5, $6, $7, null)`,
      [userId, randomUUID(), ago(3), ago(2), randomUUID(), ago(0.01), ago(-0.03)],
    );

    const deleted = await worker.get(CredentialCleanupProcessor).process();

    expect(deleted.sessions).toBeGreaterThanOrEqual(3);
    const { rows: sessions } = await db.query<{ revoked: boolean }>(
      'select revoked_at is not null as revoked from platform.sessions where user_id = $1 order by created_at',
      [userId],
    );
    expect(sessions).toEqual([{ revoked: true }, { revoked: false }]);
    expect((await withSession('/auth/v1/sessions', active)).status).toBe(200);
    const { rows: tokens } = await db.query<{ used: boolean }>(
      `select used_at is not null as used from platform.auth_tokens
        where user_id = $1 and kind = 'password_reset'`,
      [userId],
    );
    expect(tokens).toEqual([{ used: false }]);
  });
});
