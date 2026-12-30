// What partners do with the review of their themes in the Admin API (P8.4.4; ADR-028).
import { Controller, Inject, Req } from '@nestjs/common';
import {
  listThemeSubmissions,
  type RouteInput,
  type RouteReplyBody,
  submitTheme,
  type ThemeSubmission,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES } from '@sb/core';
import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { OrganizationAccess } from '../../tenancy/index.ts';
import { type SubmissionRecord, ThemeSubmissions } from '../application/submissions.ts';

export const submissionBody = ({
  createdAt,
  decidedAt,
  id,
  name,
  note,
  slug,
  status,
  version,
}: SubmissionRecord): z.input<typeof ThemeSubmission> => ({
  id: encodeTypeId(ID_PREFIXES.themeSubmission, id),
  slug,
  name,
  version,
  status,
  note,
  submittedAt: createdAt.toISOString(),
  decidedAt: decidedAt?.toISOString() ?? null,
});

@Controller()
export class ThemeSubmissionsController {
  readonly #submissions: ThemeSubmissions;
  readonly #access: OrganizationAccess;

  constructor(
    @Inject(ThemeSubmissions) submissions: ThemeSubmissions,
    @Inject(OrganizationAccess) access: OrganizationAccess,
  ) {
    this.#submissions = submissions;
    this.#access = access;
  }

  @Endpoint(submitTheme)
  async submit(
    @ContractInput() { body }: RouteInput<typeof submitTheme>,
    @CurrentStore() store: StoreContext,
  ): Promise<RouteReplyBody<typeof submitTheme, 201>> {
    const submission = submissionBody(
      orProblem(await this.#submissions.submit(store.storeId, body.files)),
    );
    noteAudit({
      submission: submission.id,
      name: submission.name,
      version: submission.version,
    });
    return submission;
  }

  @Endpoint(listThemeSubmissions)
  async list(
    @ContractInput() { params }: RouteInput<typeof listThemeSubmissions>,
    @Req() request: FastifyRequest,
  ): Promise<RouteReplyBody<typeof listThemeSubmissions, 200>> {
    const { organizationId } = orProblem(
      await this.#access.manager(request.headers.cookie, params.orgId),
    );
    return { data: (await this.#submissions.list(organizationId)).map(submissionBody) };
  }
}
