// Liveness, readiness and version of the API process (API design §10.4).
import { z } from 'zod';

import { defineRoute } from './route.ts';

const tags = ['System'];

export const Health = z
  .object({ status: z.literal('ok') })
  .meta({ id: 'Health', description: 'The process is running and answers requests.' });

export const READINESS_STATUSES = ['ready', 'degraded', 'not_ready', 'shutting_down'] as const;

export const ReadinessCheck = z
  .object({
    name: z.string().meta({ description: 'The dependency checked, for example `database`.' }),
    status: z.enum(['up', 'down']),
    critical: z
      .boolean()
      .meta({ description: 'Whether the process can serve requests without the dependency.' }),
    durationMs: z.int().min(0),
  })
  .meta({ id: 'ReadinessCheck', description: 'The result of checking one dependency.' });

export const Readiness = z
  .object({
    status: z.enum(READINESS_STATUSES).meta({
      description:
        '`ready`: every check passed. `degraded`: only non-critical checks failed. ' +
        '`not_ready`: a critical check failed. `shutting_down`: the process is draining.',
    }),
    checks: z.array(ReadinessCheck),
  })
  .meta({ id: 'Readiness', description: 'Whether the process should receive traffic.' });

export type ReadinessCheck = z.output<typeof ReadinessCheck>;

export type Readiness = z.output<typeof Readiness>;

export const Version = z
  .object({
    service: z.string(),
    version: z.string(),
    commit: z.string().nullable().meta({ description: 'The Git commit built, when known.' }),
  })
  .meta({ id: 'Version', description: 'What is running.' });

export const getHealth = defineRoute({
  operationId: 'getHealth',
  surface: 'system',
  method: 'GET',
  path: '/healthz',
  summary: 'Liveness',
  description: 'Answers 200 while the process can answer at all. It checks no dependency.',
  tags,
  responses: { 200: Health },
});

export const getReadiness = defineRoute({
  operationId: 'getReadiness',
  surface: 'system',
  method: 'GET',
  path: '/readyz',
  summary: 'Readiness',
  description:
    'Checks the database and Valkey. Answers 503 when a critical dependency is down or the ' +
    'process is shutting down, so the load balancer stops sending it requests. Valkey is not ' +
    'critical: without it the API keeps serving (system architecture §15).',
  tags,
  responses: { 200: Readiness, 503: Readiness },
});

export const getVersion = defineRoute({
  operationId: 'getVersion',
  surface: 'system',
  method: 'GET',
  path: '/version',
  summary: 'Version',
  description: 'The version and the Git commit of the running API.',
  tags,
  responses: { 200: Version },
});

export const SYSTEM_ROUTES = Object.freeze([getHealth, getReadiness, getVersion] as const);
