// Optimistic concurrency (API design §6.2; data model §2): a versioned resource carries `version`,
// sent as its `ETag`. A change sends the version it read as `If-Match`; the handler, given it as
// `expectedVersion`, changes the row only while it still has that version (`… where version = $n`),
// and otherwise calls `versionConflict` with the resource as it is now. The client receives 412
// with that state and its `ETag`, so that it can show the conflict.
import { etagOf, type RouteContract } from '@sb/contracts';
import { appError, invariant } from '@sb/core';
import { z } from 'zod';

import { AppErrorException } from './problem-filter.ts';

/** Thrown by a handler whose `expectedVersion` is no longer current; the interceptor answers it. */
export class VersionConflictException extends Error {
  override name = 'VersionConflictException';
  readonly current: unknown;

  constructor(current: unknown) {
    super('The resource has another version than the request expected');
    this.current = current;
  }
}

/**
 * Ends the request with 412 and `current`, the resource as it is now (the input of the route's
 * resource schema). Call it when the update matched no row of the expected version.
 */
export function versionConflict(current: unknown): never {
  throw new VersionConflictException(current);
}

const VERSION_CONFLICT = appError(
  'version_conflict',
  'Someone changed this since you read it. Review the current version and try again.',
);

/** The version of a serialized resource, if it has one. */
export function versionOf(body: unknown): number | undefined {
  const version: unknown =
    typeof body === 'object' && body !== null ? Reflect.get(body, 'version') : undefined;
  return typeof version === 'number' ? version : undefined;
}

/**
 * The problem a `VersionConflictException` stands for: `current` serialized through the route's
 * 412 schema, so that only declared fields leave, and its `ETag`.
 *
 * @throws {InvariantError} when the route declares no conflict, or `current` does not match it.
 */
export function versionConflictProblem(
  route: RouteContract,
  conflict: VersionConflictException,
): AppErrorException {
  const schema = route.responses[412];
  const shape: Readonly<Record<string, unknown>> =
    schema instanceof z.ZodObject ? schema.shape : {};
  const currentSchema = shape.current;
  invariant(
    currentSchema instanceof z.ZodType,
    `${route.operationId} declares no version conflict (412 with versionConflictOf)`,
  );
  const parsed = currentSchema.safeParse(conflict.current);
  invariant(
    parsed.success,
    `${route.operationId}: the current state of a version conflict does not match its contract`,
  );
  const version = versionOf(parsed.data);
  return new AppErrorException(VERSION_CONFLICT, {
    body: { current: parsed.data },
    ...(version === undefined ? {} : { headers: { etag: etagOf(version) } }),
  });
}
