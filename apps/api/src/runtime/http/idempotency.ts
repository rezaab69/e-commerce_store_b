// `Idempotency-Key` (API design §6.2): the first response to a key is stored for 24 hours and
// replayed for a retry with the same key and payload; the same key with another payload is
// refused. A request first claims its key; the claim becomes the stored response once the handler
// succeeded — for a route of a store in the unit of work of the change, so that the change and its
// stored response commit together — or is released when it failed, so that the client may retry.
import { createHash } from 'node:crypto';

import { IDEMPOTENCY_KEY_PATTERN, idempotencyOf, type RouteContract } from '@sb/contracts';
import { type AppError, appError, err, ok, type Result } from '@sb/core';

/** How long a stored response is replayed. */
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1_000;

/**
 * How long a claim holds without a stored response. A claim older than this was left by a process
 * that stopped mid-request; as the response is stored with the change, its change did not commit
 * either (for a route of a store), and a retry may claim the key again.
 */
export const IDEMPOTENCY_LEASE_MS = 2 * 60 * 1_000;

/** A key's record, as the store holds it. */
export interface IdempotencyRecord {
  readonly requestHash: string;
  readonly status: 'in_progress' | 'completed';
  readonly responseStatus: number | null;
  readonly responseBody: unknown;
}

export interface IdempotencyClaim {
  /** Whose key it is: the route, the store and the caller. */
  readonly scope: string;
  readonly key: string;
  readonly requestHash: string;
  readonly now: Date;
}

export interface StoredResponse {
  readonly status: number;
  /** The serialized body; `null` for a response without one. */
  readonly body: unknown;
}

export interface IdempotencyStore {
  /**
   * Claims `key` for this request, unless a record of it lives: a stored response not yet
   * expired, or a claim within its lease. Returns that record instead.
   */
  claim(claim: IdempotencyClaim): Promise<{ readonly record: IdempotencyRecord | null }>;
  /**
   * Stores the response of a claimed key, in the current unit of work when there is one, for
   * `IDEMPOTENCY_TTL_MS` from `now`.
   */
  complete(scope: string, key: string, response: StoredResponse, now: Date): Promise<void>;
  /** Gives up a claim, so that the key may be used again. */
  release(scope: string, key: string): Promise<void>;
}

export type IdempotencyDecision =
  | { readonly kind: 'replay'; readonly response: StoredResponse }
  | { readonly kind: 'refuse'; readonly error: AppError };

/** What to do with a request whose key already has a record. */
export function decideOnRecord(
  record: IdempotencyRecord,
  requestHash: string,
): IdempotencyDecision {
  if (record.requestHash !== requestHash) {
    return {
      kind: 'refuse',
      error: appError(
        'idempotency_conflict',
        'This idempotency key was used for a different request. Use a new key for a new request.',
      ),
    };
  }
  if (record.status === 'in_progress' || record.responseStatus === null) {
    return {
      kind: 'refuse',
      error: appError(
        'conflict',
        'A request with this idempotency key is still in progress. Retry once it has finished.',
      ),
    };
  }
  return {
    kind: 'replay',
    response: { status: record.responseStatus, body: record.responseBody },
  };
}

/**
 * The request's key, if it sent one: `null` when it sent none and the route does not require one.
 * A malformed key, or a missing required one, is a `bad_request`.
 */
export function idempotencyKeyOf(
  route: RouteContract,
  header: string | string[] | undefined,
): Result<string | null, AppError> {
  const mode = idempotencyOf(route);
  if (mode === null) return ok(null);
  if (header === undefined) {
    return mode === 'required'
      ? err(appError('bad_request', 'This request needs an Idempotency-Key header.'))
      : ok(null);
  }
  return typeof header === 'string' && IDEMPOTENCY_KEY_PATTERN.test(header)
    ? ok(header)
    : err(
        appError(
          'bad_request',
          'The Idempotency-Key header must be 1 to 255 visible ASCII characters, such as a UUID.',
        ),
      );
}

/** JSON with object keys sorted, so that the same payload always has the same fingerprint. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`);
    return `{${entries.join(',')}}`;
  }
  // JSON.stringify gives undefined for undefined, which only a top-level value can be.
  return value === undefined ? 'null' : JSON.stringify(value);
}

/** The fingerprint of a request: its route, path parameters, query and body as sent. */
export function requestHashOf(
  route: RouteContract,
  request: { readonly params: unknown; readonly query: unknown; readonly body: unknown },
): string {
  return createHash('sha256')
    .update(
      canonicalJson({
        operation: route.operationId,
        params: request.params,
        query: request.query,
        body: request.body,
      }),
    )
    .digest('hex');
}

/**
 * Whose key it is: keys of different callers, stores or routes never meet. The caller is the user
 * or the API token on a route of a store, the token on a route of a cart or a customer, and the session elsewhere. A
 * request with none keeps no key: its handler refuses it, or, as with a new cart, its answer holds
 * a secret that is never stored.
 */
export function idempotencyScopeOf(
  route: RouteContract,
  caller: {
    readonly storeId?: string;
    readonly userId?: string;
    readonly apiTokenId?: string;
    readonly sessionToken?: string;
    /** Of the cart, or of the shopper's session, that the route acts on. */
    readonly shopperToken?: string;
  },
): string | null {
  if (route.cartToken === true || route.customerToken === true) {
    if (caller.shopperToken === undefined) return null;
    const digest = createHash('sha256').update(caller.shopperToken).digest('hex');
    const kind = route.cartToken === true ? 'cart' : 'customer';
    return `${route.surface}:${route.operationId}:${caller.storeId ?? '-'}:${kind}:${digest}`;
  }
  if (caller.apiTokenId !== undefined) {
    return `${route.surface}:${route.operationId}:${caller.storeId ?? '-'}:api-token:${caller.apiTokenId}`;
  }
  const principal =
    caller.userId === undefined
      ? caller.sessionToken === undefined
        ? null
        : `session:${createHash('sha256').update(caller.sessionToken).digest('hex')}`
      : `user:${caller.userId}`;
  if (principal === null) return null;
  return `${route.surface}:${route.operationId}:${caller.storeId ?? '-'}:${principal}`;
}
