// Which response schemas are problem details (RFC 9457), sent as `application/problem+json`: the
// `Problem` schema and the conflicts that extend it. A module of its own, imported by both
// `problem.ts` and `route.ts`, so that the two do not depend on each other.
import type { z } from 'zod';

const problemSchemas = new WeakSet<z.ZodType>();

/** Marks a schema as problem details; returns it. */
export function registerProblemSchema<T extends z.ZodType>(schema: T): T {
  problemSchemas.add(schema);
  return schema;
}

/** Whether a response schema is problem details, sent as `application/problem+json`. */
export function isProblemSchema(schema: z.ZodType): boolean {
  return problemSchemas.has(schema);
}
