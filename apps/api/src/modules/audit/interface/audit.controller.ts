// Settings → Audit log (P7.5.5).
import { Controller } from '@nestjs/common';
import { listAuditLog, type RouteInput, type RouteReplyBody } from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, notFoundError, type Uuid } from '@sb/core';
import { z } from 'zod';

import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import { AuditTrail, type AuditView } from '../application/audit-trail.ts';

const SORT = 'occurredAt:desc';
const POSITION = z.tuple([z.coerce.date(), z.uuid()]);

type EntryBody = RouteReplyBody<typeof listAuditLog, 200>['data'][number];

function entryBody(entry: AuditView): EntryBody {
  const { id, occurredAt, actorType, actorId, person, action, resourceId, summary } = entry;
  return {
    id: encodeTypeId(ID_PREFIXES.auditEntry, id),
    occurredAt: occurredAt.toISOString(),
    actor: {
      type: actorType,
      id: actorId === null || actorType === 'app' ? null : encodeTypeId(ID_PREFIXES.user, actorId),
      apiTokenId:
        actorId === null || actorType !== 'app'
          ? null
          : encodeTypeId(ID_PREFIXES.apiToken, actorId),
      name: person?.name ?? null,
      email: person?.email ?? null,
    },
    action,
    resourceId,
    summary: { ...summary },
    ip: entry.ip,
    userAgent: entry.userAgent,
  };
}

function userId(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.user, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError('Account'));
  return decoded.value;
}

@Controller()
export class AuditController {
  readonly #trail: AuditTrail;

  constructor(trail: AuditTrail) {
    this.#trail = trail;
  }

  @Endpoint(listAuditLog)
  async list(
    @ContractInput() { query }: RouteInput<typeof listAuditLog>,
  ): Promise<RouteReplyBody<typeof listAuditLog, 200>> {
    const { actorId, area, occurredFrom, occurredBefore } = query;
    const position = orProblem(decodeCursor(query.cursor, SORT, POSITION));
    const entries = await this.#trail.page(
      {
        actorId: actorId === undefined ? undefined : userId(actorId),
        area,
        occurredFrom: occurredFrom === undefined ? undefined : new Date(occurredFrom),
        occurredBefore: occurredBefore === undefined ? undefined : new Date(occurredBefore),
      },
      // Verified boundary: the cursor's schema checked that the identifier is a UUID.
      position === null ? null : { at: position[0], id: position[1] as Uuid },
      query.limit + 1,
    );
    const { data, page } = pageOf(entries, query.limit, SORT, ({ occurredAt, id }) => [
      occurredAt.toISOString(),
      id,
    ]);
    return { data: data.map(entryBody), page };
  }
}
