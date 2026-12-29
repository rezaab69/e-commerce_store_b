// The API and the worker with PostgreSQL and Valkey in containers, for the integration tests that
// need people in several roles: merchants who sign up and create stores, and staff who join them
// through the real invitation flow, with the emails the worker sends recorded.
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';

import type { INestApplicationContext } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { createUuidV7Generator, decodeTypeId, type Uuid } from '@sb/core';
import type { TestMediaServices } from '@sb/testing';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { inject } from 'vitest';

import { AppModule } from '../src/app.module.ts';
import { type ApiEnv, loadApiEnv } from '../src/env.ts';
import type { EmailMessage, EmailProvider } from '../src/runtime/email/email.ts';
import { createHttpApp } from '../src/runtime/http/http-app.ts';
import { createLogger } from '../src/runtime/logging/logger.ts';
import { QUEUE_PREFIX, queueConnection } from '../src/runtime/queue/job.ts';
import { EMAIL_PROVIDER } from '../src/runtime/tokens.ts';
import { WEBHOOK_FETCHER } from '../src/modules/webhooks/index.ts';
import type { OutboundFetcher } from '../src/runtime/security/outbound-fetcher.ts';
import { WorkerModule } from '../src/worker.module.ts';
import { apiFetch } from './contract-check.ts';

interface Reply {
  readonly status: number;
  readonly text: string;
  readonly body: Record<string, unknown>;
  /** The `x-request-id` the API answered with. */
  readonly requestId: string;
  readonly headers: Headers;
}

interface CallOptions {
  readonly body?: unknown;
  readonly cookie?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface Person {
  readonly email: string;
  readonly password: string;
  readonly userId: string;
  readonly cookie: string;
}

export interface Merchant extends Person {
  readonly organizationId: string;
  readonly storeId: string;
  readonly storeUuid: Uuid;
  readonly handle: string;
  readonly storeName: string;
}

export interface Harness {
  readonly env: ApiEnv;
  readonly api: NestFastifyApplication;
  readonly worker: INestApplicationContext;
  readonly url: string;
  readonly sent: readonly EmailMessage[];
  /** What the mail server answers next instead of accepting an email, one each. */
  readonly emailFailures: Error[];
  /** Calls as the admin's browser does; every response is checked against its contract. */
  call(method: string, path: string, options?: CallOptions): Promise<Reply>;
  /** Signs an existing account in, as the admin's sign-in page does. */
  signIn(email: string, password: string): Promise<Person>;
  /** Signs a new merchant up and in, and creates a store. */
  merchantWithStore(label: string): Promise<Merchant>;
  /** Invites a new address to the merchant's store with `roleKey`; it accepts and signs in. */
  staff(merchant: Merchant, roleKey: string, label?: string): Promise<Person>;
  /** The newest invitation link's token the worker emailed to `to`. */
  invitationToken(to: string): Promise<string>;
  /** Forgets the attempt counters of the Auth API, which all requests from 127.0.0.1 share. */
  resetAttempts(): Promise<void>;
  /**
   * Refills the rate-limit buckets of every API surface, which all requests from 127.0.0.1
   * share, for a suite whose requests would spend the burst (API design §8) on a fast runner.
   */
  resetRateLimits(): Promise<void>;
  close(): Promise<void>;
}

// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password -- the password of throwaway accounts in a test database
const PASSWORD = 'correct horse battery';

/** The API's settings for the test run's object storage and imgproxy. */
function mediaSettings(media: TestMediaServices): Record<string, string> {
  return {
    STORAGE_ENDPOINT: media.storageUrl,
    STORAGE_BUCKET: media.bucket,
    STORAGE_ACCESS_KEY_ID: media.accessKeyId,
    STORAGE_SECRET_ACCESS_KEY: media.secretAccessKey,
    STORAGE_FORCE_PATH_STYLE: 'true',
    IMGPROXY_URL: media.imgproxyUrl,
    IMGPROXY_KEY: media.imgproxyKey,
    IMGPROXY_SALT: media.imgproxySalt,
  };
}

export interface HarnessOptions {
  /** Receives every log line of the API and the worker, at the most talkative level. */
  readonly onLog?: (line: string) => void;
  /** Where the API and the worker find Valkey, such as a proxy in front of the container. */
  readonly valkeyUrl?: string;
  /** The same for the runtime role's database, and for the search engine. */
  readonly databaseUrl?: string;
  readonly searchUrl?: string;
  /** What the worker sends webhooks with, in place of the fetcher that takes public addresses. */
  readonly webhookFetcher?: Pick<OutboundFetcher, 'post'>;
}

export async function startHarness({
  onLog,
  valkeyUrl: proxied,
  databaseUrl,
  searchUrl,
  webhookFetcher,
}: HarnessOptions = {}): Promise<Harness> {
  const { database, valkeyUrl, media, search } = inject('testServices');
  const env = loadApiEnv({
    overrides: {
      APP_ENV: 'test',
      DATABASE_URL: databaseUrl ?? database.runtime,
      SYSTEM_DATABASE_URL: database.system,
      VALKEY_URL: proxied ?? valkeyUrl,
      ...(media === undefined ? {} : mediaSettings(media)),
      // The master key: the test container has no application key.
      ...(search === undefined
        ? {}
        : { MEILISEARCH_URL: searchUrl ?? search.url, MEILISEARCH_API_KEY: search.masterKey }),
    },
  });
  const logger = createLogger({
    service: 'api',
    level: onLog === undefined ? 'silent' : 'trace',
    environment: env.APP_ENV,
    version: '0',
    destination: new Writable({
      write: (chunk, _encoding, callback) => {
        onLog?.(String(chunk));
        callback();
      },
    }),
  });
  const sent: EmailMessage[] = [];
  const emailFailures: Error[] = [];
  const recorder: EmailProvider = {
    name: 'recorder',
    send: (message) => {
      const failure = emailFailures.shift();
      if (failure !== undefined) return Promise.reject(failure);
      sent.push(message);
      return Promise.resolve(`<${message.reference ?? 'recorded'}@example.com>`);
    },
    close: () => undefined,
  };
  // Earlier files may have left emails in the queue; this worker would send them.
  const email = new Queue('email', {
    connection: queueConnection(env, 'sb-test-email'),
    prefix: QUEUE_PREFIX,
  });
  await email.obliterate({ force: true });
  await email.close();
  // And events by the thousand, which this worker would publish before those of its own file.
  const system = new Pool({ connectionString: database.system, max: 1 });
  await system.query(
    `UPDATE platform.outbox_events SET published_at = now(), published_to = '{}'
     WHERE published_at IS NULL`,
  );
  await system.end();
  const api = await createHttpApp(AppModule.forRoot(env, logger), {
    env,
    logger,
    ids: createUuidV7Generator(),
  });
  await api.listen({ host: '127.0.0.1', port: 0 });
  const url = (await api.getUrl()).replace('[::1]', '127.0.0.1');
  const workerSetup = Test.createTestingModule({
    imports: [WorkerModule.forRoot(env, logger)],
  })
    .overrideProvider(EMAIL_PROVIDER)
    .useValue(recorder);
  if (webhookFetcher !== undefined) {
    workerSetup.overrideProvider(WEBHOOK_FETCHER).useValue(webhookFetcher);
  }
  const workerModule = await workerSetup.compile();
  const worker: INestApplicationContext = await workerModule.init();
  const valkey = new Redis(valkeyUrl);

  async function resetAttempts(): Promise<void> {
    const keys = await valkey.keys('ratelimit:auth:*');
    if (keys.length > 0) await valkey.del(...keys);
  }

  async function resetRateLimits(): Promise<void> {
    const keys = [
      ...(await valkey.keys('ratelimit:auth:*')),
      ...(await valkey.keys('ratelimit:admin:*')),
      ...(await valkey.keys('ratelimit:platform:*')),
      ...(await valkey.keys('ratelimit:storefront:*')),
      ...(await valkey.keys('ratelimit:customer-sign-in:*')),
      ...(await valkey.keys('ratelimit:webhooks:*')),
      ...(await valkey.keys('ratelimit:form:*')),
      ...(await valkey.keys('ratelimit:waitlist:*')),
    ];
    if (keys.length > 0) await valkey.del(...keys);
  }

  async function call(method: string, path: string, options: CallOptions = {}): Promise<Reply> {
    const response = await apiFetch(`${url}${path}`, {
      method,
      headers: {
        ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
        ...options.headers,
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      text,
      body: text === '' ? {} : (JSON.parse(text) as Record<string, unknown>),
      requestId: response.headers.get('x-request-id') ?? '',
      headers: response.headers,
    };
  }

  async function signIn(email: string, password: string): Promise<Person> {
    await resetAttempts();
    const login = await apiFetch(`${url}/auth/v1/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (login.status !== 200) throw new Error(`${email} cannot sign in: ${String(login.status)}`);
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    const me = await call('GET', '/admin/v1/me', { cookie });
    const user = me.body.user as { id: string };
    return { email, password, userId: user.id, cookie };
  }

  async function merchantWithStore(label: string): Promise<Merchant> {
    const unique = randomUUID().slice(0, 8);
    const address = `${label}-${unique}@example.com`;
    await resetAttempts();
    await call('POST', '/auth/v1/signup', {
      body: { email: address, password: PASSWORD, name: label },
    });
    const person = await signIn(address, PASSWORD);
    const organizations = await call('GET', '/admin/v1/organizations', { cookie: person.cookie });
    const [organization] = organizations.body.data as { id: string }[];
    const organizationId = organization?.id ?? '';
    const handle = `${label}-${unique}`;
    const storeName = `${label} lamps ${unique}`;
    const created = await call('POST', `/admin/v1/organizations/${organizationId}/stores`, {
      cookie: person.cookie,
      body: {
        name: storeName,
        handle,
        countryCode: 'DE',
        currencyCode: 'EUR',
        timezone: 'Europe/Berlin',
        defaultLocale: 'de',
      },
    });
    if (created.status !== 201) throw new Error(`no store: ${created.text}`);
    const storeId = String(created.body.id);
    const decoded = decodeTypeId('store', storeId);
    if (!decoded.ok) throw new Error(`not a store id: ${storeId}`);
    return { ...person, organizationId, storeId, storeUuid: decoded.value, handle, storeName };
  }

  async function invitationToken(to: string): Promise<string> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const message = sent.findLast(
        (candidate) => candidate.to === to && candidate.text.includes('/accept-invitation#token='),
      );
      const token =
        message === undefined
          ? undefined
          : /accept-invitation#token=([^\s"<]+)/.exec(message.text)?.[1];
      // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- waits until an email holds a token; compares with no secret
      if (token !== undefined) return decodeURIComponent(token);
      await sleep(50);
    }
    throw new Error(`no invitation reached ${to}`);
  }

  async function staff(merchant: Merchant, roleKey: string, label = roleKey): Promise<Person> {
    const roles = await call('GET', `/admin/v1/stores/${merchant.storeId}/roles`, {
      cookie: merchant.cookie,
    });
    const role = (roles.body.data as { id: string; key: string }[]).find(
      ({ key }) => key === roleKey,
    );
    if (role === undefined) throw new Error(`no role ${roleKey}`);
    const address = `${label}-${randomUUID().slice(0, 8)}@example.com`;
    const invited = await call('POST', `/admin/v1/stores/${merchant.storeId}/invitations`, {
      cookie: merchant.cookie,
      body: { email: address, roleId: role.id },
    });
    if (invited.status !== 201) throw new Error(`not invited: ${invited.text}`);
    const token = await invitationToken(address);
    const accepted = await call('POST', '/auth/v1/invitations/accept', {
      body: { token, account: { name: label, password: PASSWORD } },
    });
    if (accepted.status !== 200) throw new Error(`not accepted: ${accepted.text}`);
    return signIn(address, PASSWORD);
  }

  return {
    env,
    api,
    worker,
    url,
    sent,
    emailFailures,
    call,
    signIn,
    merchantWithStore,
    staff,
    invitationToken,
    resetAttempts,
    resetRateLimits,
    close: async () => {
      await Promise.all([api.close(), worker.close()]);
      valkey.disconnect();
    },
  };
}
