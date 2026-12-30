// The partner profile of an organization in the Admin API (P8.3.4; ADR-027).
import { Controller, Inject, Req } from '@nestjs/common';
import { getPartner, type RouteInput, type RouteReplyBody, updatePartner } from '@sb/contracts';
import type { FastifyRequest } from 'fastify';

import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { orProblem } from '../../../runtime/http/problem-filter.ts';
import { Partners } from '../application/partners.ts';
import type { PartnerRecord } from '../application/ports.ts';
import { OrganizationAccess } from './organization-access.ts';

type PartnerBody = RouteReplyBody<typeof getPartner, 200>;

const partnerBody = ({ createdAt, ...profile }: PartnerRecord): PartnerBody => ({
  name: profile.name,
  contactEmail: profile.contactEmail,
  websiteUrl: profile.websiteUrl,
  createdAt: createdAt.toISOString(),
});

@Controller()
export class PartnersController {
  readonly #access: OrganizationAccess;
  readonly #partners: Partners;

  constructor(
    @Inject(OrganizationAccess) access: OrganizationAccess,
    @Inject(Partners) partners: Partners,
  ) {
    this.#access = access;
    this.#partners = partners;
  }

  @Endpoint(getPartner)
  async get(
    @ContractInput() { params }: RouteInput<typeof getPartner>,
    @Req() request: FastifyRequest,
  ): Promise<PartnerBody> {
    const manager = orProblem(await this.#access.manager(request.headers.cookie, params.orgId));
    return partnerBody(orProblem(await this.#partners.get(manager.userId, manager.organizationId)));
  }

  @Endpoint(updatePartner)
  async update(
    @ContractInput() { params, body }: RouteInput<typeof updatePartner>,
    @Req() request: FastifyRequest,
  ): Promise<PartnerBody> {
    const manager = orProblem(await this.#access.manager(request.headers.cookie, params.orgId));
    return partnerBody(
      orProblem(await this.#partners.update(manager, manager.organizationId, body)),
    );
  }
}
