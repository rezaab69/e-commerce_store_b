import { createHash } from 'node:crypto';

import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { OidcProvider, type OidcSettings } from './oidc-provider.ts';

const ISSUER = 'https://id.example.com';
const NOW = new Date('2026-12-26T10:00:00.000Z');
const settings: OidcSettings = {
  name: 'Example',
  issuer: ISSUER,
  clientId: 'storebuilder',
  clientSecret: 'client-secret',
  redirectUri: 'https://admin.test/sign-in/external',
};
const request = { state: 'the-state', nonce: 'the-nonce', codeVerifier: 'the-verifier' };

let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let foreign: Awaited<ReturnType<typeof generateKeyPair>>;
let idToken: string;
let tokenStatus: number;
let issuerSaid: string;
let sent: { readonly url: string; readonly body: URLSearchParams | null }[];
let reported: unknown[];

beforeAll(async () => {
  keys = await generateKeyPair('ES256');
  foreign = await generateKeyPair('ES256');
});

const signed = (
  claims: Record<string, unknown> = {},
  { key = keys.privateKey, audience = 'storebuilder', issuer = ISSUER, age = 0 } = {},
): Promise<string> => {
  const issued = Math.floor(NOW.getTime() / 1_000) - age;
  return new SignJWT({
    nonce: request.nonce,
    email: 'ada@example.com',
    email_verified: true,
    name: 'Ada',
    ...claims,
  })
    .setProtectedHeader({ alg: 'ES256', kid: 'key-1' })
    .setSubject('ada-1')
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt(issued)
    .setExpirationTime(issued + 300)
    .sign(key);
};

beforeEach(async () => {
  idToken = await signed();
  tokenStatus = 200;
  issuerSaid = ISSUER;
  sent = [];
  reported = [];
});

function provider(): OidcProvider {
  const answer = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    sent.push({ url, body: init?.body instanceof URLSearchParams ? init.body : null });
    if (url.endsWith('/.well-known/openid-configuration')) {
      return Response.json({
        issuer: issuerSaid,
        authorization_endpoint: `${ISSUER}/authorize?theme=dark`,
        token_endpoint: `${ISSUER}/token`,
        jwks_uri: `${ISSUER}/keys`,
      });
    }
    if (url.endsWith('/keys')) {
      const jwk = await exportJWK(keys.publicKey);
      return Response.json({ keys: [{ ...jwk, kid: 'key-1', alg: 'ES256' }] });
    }
    return Response.json({ id_token: idToken }, { status: tokenStatus });
  };
  return new OidcProvider(settings, {
    now: () => NOW,
    report: (error) => reported.push(error),
    fetch: answer,
  });
}

describe('OidcProvider (IDN-010)', () => {
  it('sends the browser with a challenge, never with the verifier', async () => {
    const url = new URL(await provider().authorizationUrl(request));

    expect(url.origin + url.pathname).toBe(`${ISSUER}/authorize`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      theme: 'dark',
      response_type: 'code',
      client_id: 'storebuilder',
      redirect_uri: settings.redirectUri,
      scope: 'openid email profile',
      state: 'the-state',
      nonce: 'the-nonce',
      code_challenge: createHash('sha256').update('the-verifier').digest('base64url'),
      code_challenge_method: 'S256',
    });
    expect(url.href).not.toContain('the-verifier');
  });

  it('exchanges the code and reads who it is', async () => {
    const oidc = provider();
    await expect(oidc.redeem('the-code', request)).resolves.toEqual({
      issuer: ISSUER,
      subject: 'ada-1',
      email: 'ada@example.com',
      emailVerified: true,
      name: 'Ada',
    });
    const exchange = sent.find(({ url }) => url.endsWith('/token'));
    expect(Object.fromEntries(exchange?.body ?? [])).toMatchObject({
      grant_type: 'authorization_code',
      code: 'the-code',
      code_verifier: 'the-verifier',
    });
    await oidc.redeem('the-code', request);
    expect(sent.filter(({ url }) => url.includes('.well-known'))).toHaveLength(1);
  });

  it('does not take a missing or false verification for a true one', async () => {
    for (const value of [false, 'false', undefined]) {
      idToken = await signed({ email_verified: value });
      await expect(provider().redeem('c', request)).resolves.toMatchObject({
        emailVerified: false,
      });
    }
  });

  it.each([
    ['of another sign-in', () => signed({ nonce: 'another' })],
    ['signed by somebody else', () => signed({}, { key: foreign.privateKey })],
    ['for another client', () => signed({}, { audience: 'another' })],
    ['of another issuer', () => signed({}, { issuer: 'https://evil.example.com' })],
    ['that has expired', () => signed({}, { age: 600 })],
    [
      'without a signature',
      () =>
        Promise.resolve(
          `${Buffer.from('{"alg":"none"}').toString('base64url')}.${idToken.split('.')[1] ?? ''}.`,
        ),
    ],
  ])('refuses a token %s', async (_what, token) => {
    idToken = await token();
    await expect(provider().redeem('c', request)).resolves.toBeNull();
    expect(reported).toHaveLength(1);
  });

  it('refuses a code the provider does not know, and fails when the provider does', async () => {
    tokenStatus = 400;
    await expect(provider().redeem('c', request)).resolves.toBeNull();
    tokenStatus = 502;
    await expect(provider().redeem('c', request)).rejects.toThrow('502');
  });

  it('does not follow a discovery document that names another issuer', async () => {
    issuerSaid = 'https://evil.example.com';
    await expect(provider().authorizationUrl(request)).rejects.toThrow('evil');
  });
});
