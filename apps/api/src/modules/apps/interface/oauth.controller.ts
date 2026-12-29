// The token endpoint (P8.3.1; RFC 6749 §3.2, RFC 7009; ADR-027). Its errors carry the standard's
// `error` beside our problem details, as JSON, so that client libraries read them.
import { Controller, Req, Res } from '@nestjs/common';
import {
  APP_ACCESS_TOKEN_SECONDS,
  createAppToken,
  revokeAppToken,
  type RouteInput,
  type RouteReplyBody,
} from '@sb/contracts';
import { appError, decodeTypeId, encodeTypeId, ID_PREFIXES, type Result } from '@sb/core';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { AppErrorException } from '../../../runtime/http/problem-filter.ts';
import { AppGrants } from '../application/app-grants.ts';
import type { AppRecord, GrantRefusal } from '../application/app-ports.ts';

/** RFC 6749 §5.1: nothing on the way keeps tokens. */
const NOT_KEPT = { 'cache-control': 'no-store', pragma: 'no-cache' };

interface ClientFields {
  readonly client_id?: string | undefined;
  readonly client_secret?: string | undefined;
}

function refused({ error, description }: GrantRefusal): never {
  throw new AppErrorException(
    appError(error === 'invalid_client' ? 'unauthenticated' : 'bad_request', description),
    {
      headers: {
        ...NOT_KEPT,
        ...(error === 'invalid_client' ? { 'www-authenticate': 'Basic realm="oauth"' } : {}),
      },
      body: { error, error_description: description },
    },
  );
}

function orRefused<T>(result: Result<T, GrantRefusal>): T {
  return result.ok ? result.value : refused(result.error);
}

const missing = (name: string): never =>
  refused({ error: 'invalid_request', description: `${name} is missing.` });

/** `Basic` with both parts form-encoded (RFC 6749 §2.3.1); `null` without it, or when it is broken. */
function basicCredentials(
  header: string | undefined,
): { readonly id: string; readonly secret: string } | null {
  const encoded = /^Basic +([A-Za-z0-9+/]+=*)$/i.exec(header ?? '')?.[1];
  if (encoded === undefined) return null;
  const [, id, secret] = /^([^:]*):(.*)$/s.exec(Buffer.from(encoded, 'base64').toString()) ?? [];
  if (id === undefined || secret === undefined) return null;
  try {
    return { id: decodeURIComponent(id), secret: decodeURIComponent(secret) };
  } catch {
    return null;
  }
}

@Controller()
export class OAuthController {
  readonly #grants: AppGrants;

  constructor(grants: AppGrants) {
    this.#grants = grants;
  }

  @Endpoint(createAppToken)
  async token(
    @ContractInput() { body }: RouteInput<typeof createAppToken>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<RouteReplyBody<typeof createAppToken, 200>> {
    const app = await this.#client(request, body);
    const { accessToken, permissions, refreshToken, storeId } = orRefused(
      await this.#grant(app, body),
    );
    void reply.headers(NOT_KEPT);
    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: APP_ACCESS_TOKEN_SECONDS,
      refresh_token: refreshToken,
      scope: permissions.join(' '),
      store_id: encodeTypeId(ID_PREFIXES.store, storeId),
    };
  }

  @Endpoint(revokeAppToken)
  async revoke(
    @ContractInput() { body }: RouteInput<typeof revokeAppToken>,
    @Req() request: FastifyRequest,
  ): Promise<RouteReplyBody<typeof revokeAppToken, 200>> {
    await this.#grants.revoke(await this.#client(request, body), body.token);
    return {};
  }

  #grant(app: AppRecord, body: RouteInput<typeof createAppToken>['body']) {
    switch (body.grant_type) {
      case 'authorization_code':
        return this.#grants.exchangeCode(app, {
          code: body.code ?? missing('code'),
          redirectUri: body.redirect_uri ?? missing('redirect_uri'),
          verifier: body.code_verifier ?? missing('code_verifier'),
        });
      case 'refresh_token':
        return this.#grants.refresh(app, body.refresh_token ?? missing('refresh_token'));
      default:
        return refused({
          error: 'unsupported_grant_type',
          description: 'Use authorization_code or refresh_token.',
        });
    }
  }

  async #client(request: FastifyRequest, fields: ClientFields): Promise<AppRecord> {
    const basic = basicCredentials(request.headers.authorization);
    if (basic !== null && fields.client_secret !== undefined) {
      refused({ error: 'invalid_request', description: 'Prove the client in one way, not two.' });
    }
    const id = decodeTypeId(ID_PREFIXES.app, basic?.id ?? fields.client_id ?? '');
    const secret = basic?.secret ?? fields.client_secret ?? '';
    return orRefused(await this.#grants.client(id.ok ? id.value : null, secret));
  }
}
