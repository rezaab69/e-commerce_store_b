// API tokens in the Admin API (P8-WP1). The tenant interceptor admits the caller, a person who proved
// who they are, checks the permission and opens the store's unit of work.
import { Controller } from '@nestjs/common';
import {
  createApiToken,
  getApiTokenUsage,
  listApiTokens,
  revokeApiToken,
  rotateApiToken,
  type RouteInput,
  type RouteReplyBody,
  updateApiToken,
} from '@sb/contracts';
import {
  type Clock,
  decodeTypeId,
  encodeTypeId,
  ID_PREFIXES,
  invariant,
  notFoundError,
  type Uuid,
} from '@sb/core';
import { Inject } from '@nestjs/common';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { CLOCK } from '../../../runtime/tokens.ts';
import { IdentityAccounts } from '../../identity/index.ts';
import { ApiTokens, type TokenWithSecret } from '../application/api-tokens.ts';
import type { ApiTokenRecord, TokenManager } from '../application/ports.ts';

type TokenBody = RouteReplyBody<typeof updateApiToken, 200>;
type SecretBody = RouteReplyBody<typeof createApiToken, 201>;
type UsageBody = RouteReplyBody<typeof getApiTokenUsage, 200>;

function tokenUuid(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.apiToken, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError('API token'));
  return decoded.value;
}

/** A token cannot manage tokens: `apps:manage` is no permission of one. */
function managerOf({ actor }: StoreContext): TokenManager {
  invariant(actor.kind === 'user', 'Only people manage API tokens');
  return { userId: actor.userId, permissions: actor.permissions };
}

@Controller()
export class ApiTokensController {
  readonly #tokens: ApiTokens;
  readonly #accounts: Pick<IdentityAccounts, 'byIds'>;
  readonly #clock: Clock;

  constructor(tokens: ApiTokens, accounts: IdentityAccounts, @Inject(CLOCK) clock: Clock) {
    this.#tokens = tokens;
    this.#accounts = accounts;
    this.#clock = clock;
  }

  @Endpoint(listApiTokens)
  async list(): Promise<RouteReplyBody<typeof listApiTokens, 200>> {
    return { data: await this.#bodies(await this.#tokens.list()) };
  }

  @Endpoint(createApiToken)
  async create(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body }: RouteInput<typeof createApiToken>,
  ): Promise<SecretBody> {
    const made = orProblem(await this.#tokens.create(store.storeId, managerOf(store), body));
    // The answer names the token inside `token`, where the interceptor does not look.
    noteAudit({ name: made.token.name, permissions: made.token.permissions });
    return this.#withSecret(made);
  }

  @Endpoint(updateApiToken)
  async update(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, body }: RouteInput<typeof updateApiToken>,
  ): Promise<TokenBody> {
    const token = orProblem(
      await this.#tokens.update(tokenUuid(params.apiTokenId), managerOf(store), body),
    );
    noteAudit({ name: token.name, permissions: token.permissions });
    return this.#body(token);
  }

  @Endpoint(rotateApiToken)
  async rotate(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, body }: RouteInput<typeof rotateApiToken>,
  ): Promise<RouteReplyBody<typeof rotateApiToken, 200>> {
    const rotated = orProblem(
      await this.#tokens.rotate(tokenUuid(params.apiTokenId), managerOf(store), body.overlapHours),
    );
    noteAudit({ name: rotated.token.name, overlapHours: body.overlapHours });
    return this.#withSecret(rotated);
  }

  @Endpoint(revokeApiToken)
  async revoke(@ContractInput() { params }: RouteInput<typeof revokeApiToken>): Promise<void> {
    const { name } = orProblem(await this.#tokens.revoke(tokenUuid(params.apiTokenId)));
    noteAudit({ name });
  }

  @Endpoint(getApiTokenUsage)
  async usage(
    @ContractInput() { params, query }: RouteInput<typeof getApiTokenUsage>,
  ): Promise<UsageBody> {
    const usage = orProblem(await this.#tokens.usage(tokenUuid(params.apiTokenId), query.days));
    return {
      from: usage.from,
      to: usage.to,
      days: [...usage.days],
      operations: usage.operations.map(({ deprecated, ...operation }) => ({
        ...operation,
        deprecated:
          deprecated === null
            ? null
            : {
                since: deprecated.since,
                sunset: deprecated.sunset,
                replacedBy: deprecated.replacedBy ?? null,
              },
      })),
    };
  }

  async #withSecret({ token, secret }: TokenWithSecret): Promise<SecretBody> {
    return { token: await this.#body(token), secret };
  }

  async #body(token: ApiTokenRecord): Promise<TokenBody> {
    const [body] = await this.#bodies([token]);
    invariant(body !== undefined, 'One token has one body');
    return body;
  }

  async #bodies(tokens: readonly ApiTokenRecord[]): Promise<TokenBody[]> {
    const people = await this.#accounts.byIds([
      ...new Set(tokens.map(({ createdBy }) => createdBy)),
    ]);
    const now = this.#clock.now();
    return tokens.map((token) => {
      const { createdBy, previousExpiresAt } = token;
      const person = people.get(createdBy);
      return {
        id: encodeTypeId(ID_PREFIXES.apiToken, token.id),
        name: token.name,
        permissions: [...token.permissions],
        hint: token.hint,
        createdBy:
          person === undefined
            ? null
            : { userId: encodeTypeId(ID_PREFIXES.user, createdBy), name: person.name },
        createdAt: token.createdAt.toISOString(),
        lastUsedAt: token.lastUsedAt?.toISOString() ?? null,
        expiresAt: token.expiresAt?.toISOString() ?? null,
        previousSecretExpiresAt:
          previousExpiresAt !== null && previousExpiresAt > now
            ? previousExpiresAt.toISOString()
            : null,
      };
    });
  }
}
