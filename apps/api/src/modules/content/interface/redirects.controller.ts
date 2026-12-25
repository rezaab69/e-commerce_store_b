// Redirects in the Admin API (API design §10.2; CNT-004), behind `content:read` and `content:write`.
import { Controller, Inject } from '@nestjs/common';
import {
  createRedirect,
  deleteRedirect,
  importRedirects,
  listRedirects,
  type RouteInput,
  type RouteReplyBody,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES } from '@sb/core';
import { z } from 'zod';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { orProblem } from '../../../runtime/http/problem-filter.ts';
import { type RedirectRecord, RedirectUseCases } from '../application/redirects.ts';
import { uuidOf } from './page-bodies.ts';

type RedirectBody = RouteReplyBody<typeof createRedirect, 201>;

const LIST_SORT = 'from:asc';
const LIST_POSITION = z.tuple([z.string()]);

function redirectBody({ id, from, to, kind, createdAt }: RedirectRecord): RedirectBody {
  return {
    id: encodeTypeId(ID_PREFIXES.redirect, id),
    from,
    to,
    kind,
    createdAt: createdAt.toISOString(),
  };
}

@Controller()
export class RedirectsController {
  readonly #useCases: RedirectUseCases;

  constructor(@Inject(RedirectUseCases) useCases: RedirectUseCases) {
    this.#useCases = useCases;
  }

  @Endpoint(listRedirects)
  async listRedirects(
    @ContractInput() { query }: RouteInput<typeof listRedirects>,
  ): Promise<RouteReplyBody<typeof listRedirects, 200>> {
    const after = orProblem(decodeCursor(query.cursor, LIST_SORT, LIST_POSITION));
    const redirects = await this.#useCases.list({
      limit: query.limit + 1,
      after: after === null ? null : after[0],
      search: query.q ?? null,
    });
    const listed = pageOf(redirects, query.limit, LIST_SORT, ({ from }) => [from]);
    return { data: listed.data.map(redirectBody), page: listed.page };
  }

  @Endpoint(createRedirect)
  async createRedirect(
    @ContractInput() { body }: RouteInput<typeof createRedirect>,
  ): Promise<RedirectBody> {
    const redirect = orProblem(await this.#useCases.create(body.from, body.to));
    noteAudit({ from: redirect.from, to: redirect.to });
    return redirectBody(redirect);
  }

  @Endpoint(deleteRedirect)
  async deleteRedirect(
    @ContractInput() { params }: RouteInput<typeof deleteRedirect>,
  ): Promise<void> {
    const redirect = orProblem(await this.#useCases.delete(uuidOf('redirect', params.redirectId)));
    noteAudit({ from: redirect.from, to: redirect.to });
  }

  @Endpoint(importRedirects)
  async importRedirects(
    @ContractInput() { body }: RouteInput<typeof importRedirects>,
  ): Promise<RouteReplyBody<typeof importRedirects, 200>> {
    const { created, updated, problems } = orProblem(await this.#useCases.import(body.csv));
    noteAudit({ created, updated, problems: problems.length });
    return { created, updated, problems: problems.map((problem) => ({ ...problem })) };
  }
}
