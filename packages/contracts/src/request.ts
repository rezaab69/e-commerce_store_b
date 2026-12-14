// Applies a route contract to a request and to a response, on the server and in tests.
import {
  type AppError,
  err,
  type FieldIssue,
  invariant,
  InvariantError,
  notFoundError,
  ok,
  type Result,
  validationError,
} from '@sb/core';
import type { z } from 'zod';

import { parseIfMatch } from './headers.ts';
import { type HttpStatus, requiresIfMatch, type RouteContract, type RouteInput } from './route.ts';

/** The parts of a request a contract validates, as the HTTP framework parsed them. */
export interface RawRouteInput {
  readonly params: unknown;
  readonly query: unknown;
  readonly body: unknown;
  /** The `If-Match` header, read for a change to a versioned resource. */
  readonly ifMatch?: string | undefined;
}

function holdsNul(value: unknown): boolean {
  if (typeof value === 'string') return value.includes('\0');
  return typeof value === 'object' && value !== null && Object.values(value).some(holdsNul);
}

function nulIssues(query: unknown): FieldIssue[] {
  return Object.entries(query ?? {})
    .filter(([, value]) => holdsNul(value))
    .map(([path]) => ({
      path,
      code: 'invalid_format',
      message: 'The NUL character is not allowed.',
    }));
}

/**
 * Validates a request against its contract.
 *
 * - An invalid path parameter answers `not_found`: no resource can have that address.
 * - A change to a versioned resource without `If-Match` answers `precondition_required`, and one
 *   whose `If-Match` is not an entity tag of this API `bad_request`.
 * - Invalid query and body fields answer `validation_error`, listing every field at once.
 * - The NUL character (`%00`) in an address is refused as invalid: PostgreSQL stores no text with
 *   it, and fails on a query that compares with one.
 * - Undeclared fields are dropped, so a handler sees only what its contract declares.
 */
export function parseRouteInput<R extends RouteContract>(
  route: R,
  raw: RawRouteInput,
): Result<RouteInput<R>, AppError> {
  let params: unknown = {};
  if (route.params !== undefined) {
    const parsed = route.params.safeParse(raw.params ?? {});
    if (!parsed.success || holdsNul(parsed.data)) return err(notFoundError('Resource'));
    params = parsed.data;
  }
  let expectedVersion: number | undefined;
  if (requiresIfMatch(route)) {
    const version = parseIfMatch(raw.ifMatch);
    if (!version.ok) return err(version.error);
    expectedVersion = version.value;
  }

  const issues: FieldIssue[] = [];
  let query: unknown = {};
  if (route.query !== undefined) {
    const parsed = route.query.safeParse(raw.query ?? {});
    if (parsed.success) {
      query = parsed.data;
      issues.push(...nulIssues(parsed.data));
    } else issues.push(...toFieldIssues(parsed.error));
  }
  let body: unknown;
  if (route.body !== undefined) {
    const parsed = route.body.safeParse(raw.body);
    if (parsed.success) body = parsed.data;
    else issues.push(...toFieldIssues(parsed.error));
  }
  if (issues.length > 0) return err(validationError(issues));

  // Verified boundary: each part was parsed by the schema the route's type is derived from.
  return ok({ params, query, body, expectedVersion } as RouteInput<R>);
}

/**
 * The body to send for `status`, as its schema outputs it: fields the contract does not declare
 * are dropped, so they cannot leak.
 *
 * @throws {InvariantError} when the route does not declare `status` or the body does not match.
 *   Both are defects in the handler; the message names paths, never values.
 */
export function serializeResponse(
  route: RouteContract,
  status: HttpStatus,
  body: unknown,
): unknown {
  const schema = route.responses[status];
  invariant(schema !== undefined, `${route.operationId} declares no ${String(status)} response`);
  if (schema === null) {
    invariant(body === undefined, `${route.operationId}: a ${String(status)} response has no body`);
    return undefined;
  }
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  const where = parsed.error.issues
    .map((issue) => `${formatIssuePath(issue.path) || '(body)'} ${issue.code}`)
    .join(', ');
  throw new InvariantError(
    `${route.operationId}: the ${String(status)} response does not match its contract: ${where}`,
  );
}

function toFieldIssues(error: z.ZodError): FieldIssue[] {
  return error.issues.map((issue) => ({
    path: formatIssuePath(issue.path),
    code: issue.code,
    message: issue.message,
  }));
}

/** `['variants', 0, 'price', 'amount']` → `variants[0].price.amount`; the root is `''`. */
export function formatIssuePath(path: readonly PropertyKey[]): string {
  let formatted = '';
  for (const segment of path) {
    if (typeof segment === 'number') formatted += `[${String(segment)}]`;
    else formatted += formatted === '' ? String(segment) : `.${String(segment)}`;
  }
  return formatted;
}
