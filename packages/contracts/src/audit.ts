// The audit log of a store in the Admin API (P7.5.5; IDN-008; security §12): who did what, when and
// from where. It is written by the routes themselves (`audit` of a route contract) and only read here.
import { z } from 'zod';

import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery } from './list.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const Moment = z.iso.datetime({ offset: true });

/** What selects entries, in the list and in an export (`createBulkJob`, `audit_export`). */
export const auditFilterShape = {
  actorId: typeIdSchema('user').optional().meta({ description: 'Only what this person did.' }),
  area: z
    .string()
    .regex(/^[a-z_]{1,40}$/)
    .optional()
    .meta({
      description: 'What was acted on: the part of `action` before the dot.',
      examples: ['product'],
    }),
  occurredFrom: Moment.optional(),
  occurredBefore: Moment.optional(),
};

export const AuditLogEntry = z
  .object({
    id: typeIdSchema('auditEntry'),
    occurredAt: z.iso.datetime({ offset: false, precision: 3 }),
    actor: z
      .object({
        type: z.enum(['user', 'staff', 'app', 'system', 'anonymous']).meta({
          description:
            '`app` is a program with an API token; `staff` and `system` are the platform; ' +
            '`anonymous` nobody signed in.',
        }),
        id: typeIdSchema('user').nullable(),
        apiTokenId: typeIdSchema('apiToken').nullable(),
        name: z.string().nullable(),
        email: z.string().nullable(),
      })
      .meta({
        description:
          'Name and email as they are now, or the API token’s name; null for an account that is gone.',
      }),
    action: z.string().meta({ examples: ['product.updated'] }),
    resourceId: z.string().nullable(),
    summary: z
      .record(z.string(), z.unknown())
      .meta({ description: 'What changed, by field; never a secret.' }),
    ip: z.string().nullable(),
    userAgent: z.string().nullable(),
  })
  .meta({ id: 'AuditLogEntry' });

export const listAuditLog = defineRoute({
  operationId: 'listAuditLog',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/audit-log',
  summary: 'List the audit log',
  description:
    'What was done in the store and in its organization, newest first. `createBulkJob` with ' +
    '`audit_export` gives the same entries as a file.',
  tags: ['Audit log'],
  permission: 'audit:read',
  params: z.object({ storeId: StoreId }),
  query: z.object({ ...pageQuery, ...auditFilterShape }),
  responses: {
    200: listOf(AuditLogEntry).meta({ id: 'AuditLogEntryList' }),
    401: Problem,
    403: Problem,
    404: Problem,
    422: Problem,
  },
});

export const AUDIT_ROUTES = Object.freeze([listAuditLog] as const);
