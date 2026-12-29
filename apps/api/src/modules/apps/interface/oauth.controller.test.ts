// The token endpoint over memory: how a program proves who it is, and what it is told when it does
// not (RFC 6749 §2.3.1, §5.2). The same routes over HTTP and PostgreSQL are in apps.int.test.ts.
import { createAppToken } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { AppErrorException } from '../../../runtime/http/problem-filter.ts';
import { appsBed, CALLBACK, VERIFIER } from '../test-support/apps-testbed.ts';
import { OAuthController } from './oauth.controller.ts';

const basic = (id: string, secret: string) =>
  `Basic ${Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString('base64')}`;

async function setup() {
  const bed = appsBed();
  const controller = new OAuthController(bed.grants);
  const { app, clientSecret } = await bed.register();
  const id = encodeTypeId(ID_PREFIXES.app, app.id);
  const sent: Record<string, string> = {};
  const reply = { headers: (values: object) => Object.assign(sent, values) } as never;
  const from = (authorization?: string) => ({ headers: { authorization } }) as never;
  return {
    bed,
    app,
    id,
    clientSecret,
    sent,
    code: async () => ({
      grant_type: 'authorization_code',
      code: await bed.code(app),
      redirect_uri: CALLBACK,
      code_verifier: VERIFIER,
    }),
    token: (body: object, authorization?: string) =>
      controller.token({ body } as never, from(authorization), reply),
    revoke: (body: object, authorization?: string) =>
      controller.revoke({ body } as never, from(authorization)),
  };
}

/** What a refused program reads: the standard's error, the status' code and the headers. */
async function refusalOf(answer: Promise<unknown>) {
  const thrown: unknown = await answer.then(
    () => null,
    (error: unknown) => error,
  );
  if (!(thrown instanceof AppErrorException)) throw new Error('Expected a refusal');
  return thrown;
}

describe('the token endpoint (ADR-027)', () => {
  it('gives tokens for a code to a program that proves itself by Basic, kept by nobody', async () => {
    const { token, code, id, clientSecret, sent } = await setup();
    const answer = await token(await code(), basic(id, clientSecret));
    expect(createAppToken.responses[200].parse(answer)).toEqual(answer);
    expect(answer.token_type).toBe('Bearer');
    expect(sent).toMatchObject({ 'cache-control': 'no-store' });
  });

  it('takes the credentials in the body too, and gives new tokens for a refresh token', async () => {
    const { token, code, id, clientSecret } = await setup();
    const client = { client_id: id, client_secret: clientSecret };
    const first = await token({ ...(await code()), ...client });
    const next = await token({
      grant_type: 'refresh_token',
      refresh_token: first.refresh_token,
      ...client,
    });
    expect(next.store_id).toBe(first.store_id);
    expect(next.access_token).not.toBe(first.access_token);
  });

  it.each([
    ['no credentials', () => undefined],
    ['a wrong secret', (id: string) => basic(id, 'sbs_wrong')],
    ['an identifier that is none', () => basic('nobody', 'sbs_wrong')],
    ['a header without a colon', () => `Basic ${Buffer.from('nobody').toString('base64')}`],
    ['broken encoding', () => `Basic ${Buffer.from('%zz:%zz').toString('base64')}`],
    ['another scheme', () => 'Bearer sba_token'],
  ])('refuses %s as an unknown client', async (_, header) => {
    const { token, code, id } = await setup();
    expect(await refusalOf(token(await code(), header(id)))).toMatchObject({
      error: { code: 'unauthenticated' },
      extras: {
        body: { error: 'invalid_client' },
        headers: { 'cache-control': 'no-store', 'www-authenticate': 'Basic realm="oauth"' },
      },
    });
  });

  it('refuses two proofs at once, what is missing, and grants it does not know', async () => {
    const { token, code, id, clientSecret } = await setup();
    const proof = basic(id, clientSecret);
    const error = async (body: object) => {
      const refusal = await refusalOf(token(body, proof));
      expect(refusal.error.code).toBe('bad_request');
      return refusal.extras.body?.error;
    };
    const full = await code();
    expect(await error({ ...full, client_secret: clientSecret })).toBe('invalid_request');
    for (const field of ['code', 'redirect_uri', 'code_verifier']) {
      expect(await error({ ...full, [field]: undefined })).toBe('invalid_request');
    }
    expect(await error({ grant_type: 'refresh_token' })).toBe('invalid_request');
    expect(await error({ grant_type: 'password' })).toBe('unsupported_grant_type');
    expect(await error({ ...full, code_verifier: 'x'.repeat(43) })).toBe('invalid_grant');
  });

  it('revokes a token, and says the same of one it does not know', async () => {
    const { token, revoke, code, id, clientSecret } = await setup();
    const proof = basic(id, clientSecret);
    const { refresh_token: refresh } = await token(await code(), proof);
    expect(await revoke({ token: refresh }, proof)).toEqual({});
    expect(await revoke({ token: 'sbr_unknown' }, proof)).toEqual({});
    const again = await refusalOf(
      token({ grant_type: 'refresh_token', refresh_token: refresh }, proof),
    );
    expect(again.extras.body).toMatchObject({ error: 'invalid_grant' });
  });
});
