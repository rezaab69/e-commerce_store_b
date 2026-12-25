// Customer segments in the Admin API (API design §10.2; CUS-004). The tenant interceptor admits the
// caller to the store, checks `customers:read` or `customers:write` and opens the store's unit of
// work; `If-Match` arrives as `expectedVersion` (API design §6.2).
import { Controller, Inject } from '@nestjs/common';
import {
  countSegmentMatches,
  createSegment,
  deleteSegment,
  getSegment,
  listSegments,
  type RouteInput,
  type RouteReplyBody,
  updateSegment,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, notFoundError, type Uuid } from '@sb/core';
import { z } from 'zod';

import { versionConflict } from '../../../runtime/http/concurrency.ts';
import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import { SegmentUseCases } from '../application/segments.ts';
import type { Segment } from '../domain/segment.ts';
import { definedFields } from './defined-fields.ts';

type SegmentBody = RouteReplyBody<typeof getSegment, 200>;

const POSITION = z.tuple([z.string(), z.uuid()]);

function segmentUuid(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.segment, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError('Segment'));
  return decoded.value;
}

function segmentBody(segment: Segment): SegmentBody {
  return {
    id: encodeTypeId(ID_PREFIXES.segment, segment.id),
    name: segment.name,
    match: segment.match,
    conditions: segment.conditions.map((condition) => ({ ...condition })),
    customersCount: segment.customersCount,
    countedAt: segment.countedAt.toISOString(),
    createdAt: segment.createdAt.toISOString(),
    updatedAt: segment.updatedAt.toISOString(),
    version: segment.version,
  };
}

@Controller()
export class SegmentsController {
  readonly #segments: SegmentUseCases;

  constructor(@Inject(SegmentUseCases) segments: SegmentUseCases) {
    this.#segments = segments;
  }

  @Endpoint(listSegments)
  async list(
    @ContractInput() { query }: RouteInput<typeof listSegments>,
  ): Promise<RouteReplyBody<typeof listSegments, 200>> {
    const { field, direction } = query.sort;
    const sort = `${field}:${direction}`;
    const after = orProblem(decodeCursor(query.cursor, sort, POSITION));
    const segments = await this.#segments.list({
      // One more than the page: it tells whether there is a next one.
      limit: query.limit + 1,
      sort: { field, direction },
      // Verified boundary: the cursor's schema checked that the identifier is a UUID.
      after:
        after === null
          ? null
          : { value: field === 'name' ? after[0] : new Date(after[0]), id: after[1] as Uuid },
      search: query.q ?? null,
    });
    const listed = pageOf(segments, query.limit, sort, (segment) => [
      field === 'name' ? segment.name : segment.createdAt.toISOString(),
      segment.id,
    ]);
    return { data: listed.data.map(segmentBody), page: listed.page };
  }

  @Endpoint(countSegmentMatches)
  async count(
    @ContractInput() { query }: RouteInput<typeof countSegmentMatches>,
  ): Promise<RouteReplyBody<typeof countSegmentMatches, 200>> {
    return { count: await this.#segments.count(query) };
  }

  @Endpoint(createSegment)
  async create(@ContractInput() { body }: RouteInput<typeof createSegment>): Promise<SegmentBody> {
    return segmentBody(orProblem(await this.#segments.create(body)));
  }

  @Endpoint(getSegment)
  async get(@ContractInput() { params }: RouteInput<typeof getSegment>): Promise<SegmentBody> {
    return segmentBody(orProblem(await this.#segments.get(segmentUuid(params.segmentId))));
  }

  @Endpoint(updateSegment)
  async update(
    @ContractInput() { params, body, expectedVersion }: RouteInput<typeof updateSegment>,
  ): Promise<SegmentBody> {
    const outcome = orProblem(
      await this.#segments.update(
        segmentUuid(params.segmentId),
        expectedVersion,
        definedFields(body),
      ),
    );
    if (outcome.kind === 'conflict') versionConflict(segmentBody(outcome.current));
    return segmentBody(outcome.segment);
  }

  @Endpoint(deleteSegment)
  async delete(@ContractInput() { params }: RouteInput<typeof deleteSegment>): Promise<void> {
    orProblem(await this.#segments.delete(segmentUuid(params.segmentId)));
  }
}
