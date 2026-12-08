// Invitation acceptance in the Auth API (API design §10.1; P1.4.3). The token travels in the
// body, never in a URL. Accepting needs the session of the invited address's account, or the
// details of the account to create for it; a new account then signs in as usual.
import { Controller, Inject, Req } from '@nestjs/common';
import {
  acceptInvitation,
  previewInvitation,
  type RouteInput,
  type RouteReplyBody,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES } from '@sb/core';
import type { FastifyRequest } from 'fastify';

import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { orProblem } from '../../../runtime/http/problem-filter.ts';
import { SessionAuthenticator } from '../../identity/index.ts';
import type { TenancyUseCases } from '../application/use-cases.ts';
import { TENANCY_USE_CASES } from '../tenancy.tokens.ts';
import { roleSummaryBody } from './staff.controller.ts';

@Controller()
export class InvitationAcceptanceController {
  readonly #useCases: TenancyUseCases;
  readonly #sessions: SessionAuthenticator;

  constructor(
    @Inject(TENANCY_USE_CASES) useCases: TenancyUseCases,
    sessions: SessionAuthenticator,
  ) {
    this.#useCases = useCases;
    this.#sessions = sessions;
  }

  @Endpoint(previewInvitation)
  async previewInvitation(
    @ContractInput() { body }: RouteInput<typeof previewInvitation>,
  ): Promise<RouteReplyBody<typeof previewInvitation, 200>> {
    const preview = orProblem(await this.#useCases.previewInvitation.execute(body.token));
    return {
      email: preview.email,
      storeName: preview.storeName,
      organizationName: preview.organizationName,
      inviterName: preview.inviterName,
      role: roleSummaryBody(preview.role),
      status: preview.status,
      expiresAt: preview.expiresAt.toISOString(),
      hasAccount: preview.hasAccount,
    };
  }

  @Endpoint(acceptInvitation)
  async acceptInvitation(
    @ContractInput() { body }: RouteInput<typeof acceptInvitation>,
    @Req() request: FastifyRequest,
  ): Promise<RouteReplyBody<typeof acceptInvitation, 200>> {
    const session = await this.#sessions.authenticate(request.headers.cookie);
    const accepted = orProblem(
      await this.#useCases.acceptInvitation.execute({
        token: body.token,
        signedIn: session.ok ? { userId: session.value.userId, email: session.value.email } : null,
        account: body.account,
      }),
    );
    return {
      organizationId: encodeTypeId(ID_PREFIXES.organization, accepted.organizationId),
      storeId: encodeTypeId(ID_PREFIXES.store, accepted.storeId),
      accountCreated: accepted.accountCreated,
    };
  }
}
