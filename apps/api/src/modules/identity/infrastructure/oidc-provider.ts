// OpenID Connect (IDN-010): the authorization-code flow with PKCE against the one provider of the
// configuration, whichever it is: Keycloak, Authentik, a company's own. Its endpoints come from its
// discovery document. The ID token arrives straight from the provider over TLS and is verified all
// the same: signature, issuer, audience, expiry and the nonce of this very sign-in.
import { createHash } from 'node:crypto';

import { createRemoteJWKSet, customFetch, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';

import type {
  ExternalIdentityProvider,
  ExternalProfile,
  ExternalSignInRequest,
} from '../application/ports.ts';

export interface OidcSettings {
  readonly name: string;
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret: string;
  /** The admin's page the provider sends people back to. */
  readonly redirectUri: string;
}

const TIMEOUT_MS = 10_000;
/** Of the discovery document: providers rarely move their endpoints. */
const DISCOVERY_MS = 60 * 60_000;
/** Asymmetric ones alone: a token "signed" with something public is no proof. */
const ALGORITHMS = ['RS256', 'PS256', 'ES256', 'EdDSA'];

const Discovery = z.object({
  issuer: z.string(),
  authorization_endpoint: z.url(),
  token_endpoint: z.url(),
  jwks_uri: z.url(),
});

const TokenAnswer = z.object({ id_token: z.string().max(20_000) });

const Claims = z.object({
  sub: z.string().min(1).max(255),
  nonce: z.string(),
  email: z.email().max(254).optional(),
  // Some providers send the text "true".
  email_verified: z.union([z.boolean(), z.stringbool()]).optional(),
  name: z.string().optional(),
});

interface Endpoints extends z.output<typeof Discovery> {
  readonly keys: JWTVerifyGetKey;
}

export class OidcProvider implements ExternalIdentityProvider {
  readonly #settings: OidcSettings;
  readonly #fetch: typeof fetch;
  readonly #now: () => Date;
  readonly #report: (error: unknown) => void;
  #known: { readonly endpoints: Endpoints; readonly until: number } | null = null;

  constructor(
    settings: OidcSettings,
    {
      now,
      report,
      fetch: request = fetch,
    }: {
      readonly now: () => Date;
      readonly report: (error: unknown) => void;
      readonly fetch?: typeof fetch;
    },
  ) {
    this.#settings = settings;
    this.#now = now;
    this.#report = report;
    this.#fetch = request;
  }

  get name(): string {
    return this.#settings.name;
  }

  async authorizationUrl({ state, nonce, codeVerifier }: ExternalSignInRequest): Promise<string> {
    const { authorization_endpoint: endpoint } = await this.#endpoints();
    const url = new URL(endpoint);
    const parameters = {
      response_type: 'code',
      client_id: this.#settings.clientId,
      redirect_uri: this.#settings.redirectUri,
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: createHash('sha256').update(codeVerifier).digest('base64url'),
      code_challenge_method: 'S256',
    };
    for (const [name, value] of Object.entries(parameters)) url.searchParams.set(name, value);
    return url.href;
  }

  async redeem(
    code: string,
    { nonce, codeVerifier }: Pick<ExternalSignInRequest, 'nonce' | 'codeVerifier'>,
  ): Promise<ExternalProfile | null> {
    const { token_endpoint: endpoint, issuer, keys } = await this.#endpoints();
    const { clientId, clientSecret, redirectUri } = this.#settings;
    const answer = await this.#reported(() =>
      this.#fetch(endpoint, {
        method: 'POST',
        headers: { accept: 'application/json' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
          code_verifier: codeVerifier,
          client_id: clientId,
          client_secret: clientSecret,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }),
    );
    if (answer.status >= 500) {
      const failure = new Error(`The identity provider answered ${String(answer.status)}`);
      this.#report(failure);
      throw failure;
    }
    if (!answer.ok) return this.#refused(`The token endpoint answered ${String(answer.status)}`);
    try {
      const { id_token: idToken } = TokenAnswer.parse(await answer.json());
      const { payload } = await jwtVerify(idToken, keys, {
        issuer,
        audience: clientId,
        algorithms: ALGORITHMS,
        requiredClaims: ['exp', 'iat', 'sub'],
        clockTolerance: 60,
        currentDate: this.#now(),
      });
      const claims = Claims.parse(payload);
      if (claims.nonce !== nonce) return this.#refused('The nonce is of another sign-in');
      return {
        issuer,
        subject: claims.sub,
        email: claims.email ?? null,
        emailVerified: claims.email_verified === true,
        name: claims.name ?? null,
      };
    } catch (error) {
      this.#report(error);
      return null;
    }
  }

  #refused(why: string): null {
    this.#report(new Error(why));
    return null;
  }

  async #endpoints(): Promise<Endpoints> {
    const now = this.#now().getTime();
    if (this.#known !== null && now < this.#known.until) return this.#known.endpoints;
    const { issuer } = this.#settings;
    const document = await this.#reported(async () => {
      const response = await this.#fetch(
        `${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`,
        { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) },
      );
      if (!response.ok) throw new Error(`Discovery answered ${String(response.status)}`);
      const found = Discovery.parse(await response.json());
      if (found.issuer !== issuer) throw new Error(`Discovery names the issuer ${found.issuer}`);
      return found;
    });
    const keys = createRemoteJWKSet(new URL(document.jwks_uri), {
      timeoutDuration: TIMEOUT_MS,
      [customFetch]: this.#fetch,
    });
    const endpoints = { ...document, keys };
    this.#known = { endpoints, until: now + DISCOVERY_MS };
    return endpoints;
  }

  async #reported<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      this.#report(error);
      throw error;
    }
  }
}
