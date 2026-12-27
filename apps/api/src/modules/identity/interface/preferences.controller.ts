// What a person chooses for their own account (P7.9.2, P7.9.4).
import { Controller, Inject, Req } from '@nestjs/common';
import {
  getMyPreferences,
  type RouteInput,
  type RouteReplyBody,
  stopOnboardingEmails,
  updateMyPreferences,
} from '@sb/contracts';
import type { FastifyRequest } from 'fastify';

import type { ApiEnv } from '../../../env.ts';
import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { orProblem } from '../../../runtime/http/problem-filter.ts';
import { API_ENV } from '../../../runtime/tokens.ts';
import type { Authenticated } from '../application/sessions.ts';
import type { IdentityUseCases } from '../application/use-cases.ts';
import { IDENTITY_USE_CASES } from '../identity.tokens.ts';
import { readSessionToken } from './session-cookie.ts';

@Controller()
export class PreferencesController {
  readonly #useCases: IdentityUseCases;
  readonly #keys: string;

  constructor(
    @Inject(IDENTITY_USE_CASES) useCases: IdentityUseCases,
    @Inject(API_ENV) env: Pick<ApiEnv, 'PREVIEW_TOKEN_KEYS'>,
  ) {
    this.#useCases = useCases;
    this.#keys = env.PREVIEW_TOKEN_KEYS;
  }

  @Endpoint(getMyPreferences)
  async get(@Req() request: FastifyRequest): Promise<RouteReplyBody<typeof getMyPreferences, 200>> {
    return this.#useCases.preferences.read(await this.#authenticate(request));
  }

  @Endpoint(updateMyPreferences)
  async update(
    @ContractInput() { body }: RouteInput<typeof updateMyPreferences>,
    @Req() request: FastifyRequest,
  ): Promise<RouteReplyBody<typeof updateMyPreferences, 200>> {
    return this.#useCases.preferences.execute(await this.#authenticate(request), body);
  }

  @Endpoint(stopOnboardingEmails)
  async stop(
    @ContractInput() { body }: RouteInput<typeof stopOnboardingEmails>,
  ): Promise<undefined> {
    orProblem(await this.#useCases.preferences.stopTips(this.#keys, body.token));
    return undefined;
  }

  async #authenticate(request: FastifyRequest): Promise<Authenticated> {
    return orProblem(
      await this.#useCases.authenticate.execute(readSessionToken(request.headers.cookie)),
    );
  }
}
