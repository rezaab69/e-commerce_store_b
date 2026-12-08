// The typed API client (tech stack §3.2): its methods and their types come from the route
// contracts themselves, so there is no generated code to drift from the API.
import {
  type HttpStatus,
  IDEMPOTENCY_KEY_HEADER,
  idempotencyOf,
  IF_MATCH_HEADER,
  etagOf,
  isForgeryProtected,
  Problem,
  PROBLEM_CONTENT_TYPE,
  REQUEST_FORGERY_HEADER,
  requiresIfMatch,
  type RouteContract,
  type RouteExpectedVersion,
  type RouteResponseBody,
} from '@sb/contracts';
import { invariant } from '@sb/core';
import type { z } from 'zod';

type ParamsPart<R extends RouteContract> = R extends {
  readonly params: infer S extends z.ZodType;
}
  ? { readonly params: z.input<S> }
  : { readonly params?: never };

type QueryPart<R extends RouteContract> = R extends { readonly query: infer S extends z.ZodType }
  ? object extends z.input<S>
    ? { readonly query?: z.input<S> }
    : { readonly query: z.input<S> }
  : { readonly query?: never };

type BodyPart<R extends RouteContract> = R extends { readonly body: infer S extends z.ZodType }
  ? { readonly body: z.input<S> }
  : { readonly body?: never };

/**
 * `idempotencyKey`, sent as `Idempotency-Key` (API design §6.2): required where the contract says
 * so, optional on the other `POST` routes of the Admin and Storefront APIs. Reuse it to retry.
 */
type IdempotencyPart<R extends RouteContract> = R extends { readonly idempotency: 'required' }
  ? { readonly idempotencyKey: string }
  : R extends { readonly surface: 'admin' | 'storefront'; readonly method: 'POST' }
    ? { readonly idempotencyKey?: string }
    : { readonly idempotencyKey?: never };

/** `expectedVersion`, sent as `If-Match`: the version a change to a versioned resource read. */
type VersionPart<R extends RouteContract> =
  RouteExpectedVersion<R> extends number
    ? { readonly expectedVersion: number }
    : { readonly expectedVersion?: never };

/** What a call sends: exactly the parts its contract declares, in their input form. */
export type RouteRequest<R extends RouteContract> = ParamsPart<R> &
  QueryPart<R> &
  BodyPart<R> &
  IdempotencyPart<R> &
  VersionPart<R>;

export interface CallOptions {
  /** Cancels the request, as TanStack Query does when a query is no longer needed. */
  readonly signal?: AbortSignal;
}

type CallArgs<R extends RouteContract> =
  object extends RouteRequest<R>
    ? [request?: RouteRequest<R>, options?: CallOptions]
    : [request: RouteRequest<R>, options?: CallOptions];

/** The body of the route's success response, as its schema outputs it. */
export type RouteResult<R extends RouteContract> = RouteResponseBody<R, R['successStatus']>;

/** One method per route, named after its `operationId`. */
export type ApiClient<Routes extends readonly RouteContract[]> = {
  readonly [R in Routes[number] as R['operationId']]: (
    ...args: CallArgs<R>
  ) => Promise<RouteResult<R>>;
};

export interface ApiClientOptions {
  /** Where the API is: an origin such as `https://api.example.com`, or a same-origin path. */
  readonly baseUrl: string;
  /** Defaults to the global `fetch`. */
  readonly fetch?: typeof fetch;
  /**
   * `include` when the API is on another origin than the page, as for the deployed admin calling
   * `api.<domain>`: the session cookie must travel with the request. Defaults to `same-origin`.
   */
  readonly credentials?: RequestCredentials;
}

/**
 * - `network`: no response arrived.
 * - `status`: the API answered with another status than the route's success status.
 * - `contract`: the success response does not match its contract.
 */
export type ApiErrorKind = 'network' | 'status' | 'contract';

interface ApiErrorDetails {
  readonly kind: ApiErrorKind;
  readonly operationId: string;
  readonly status: number | null;
  readonly problem?: Problem | null;
  readonly requestId?: string | null;
  readonly current?: unknown;
  readonly cause?: unknown;
}

/** A call that did not produce its success response. Messages are for developers, not users. */
export class ApiError extends Error {
  override name = 'ApiError';
  readonly kind: ApiErrorKind;
  readonly operationId: string;
  /** The HTTP status, or `null` when no response arrived. */
  readonly status: number | null;
  /** The problem details of the response (API design §7), when it carried valid ones. */
  readonly problem: Problem | null;
  /** The response's `X-Request-Id`, which support can find in the logs. */
  readonly requestId: string | null;
  /**
   * On a `version_conflict` (412), the resource as it is now, validated by the route's contract,
   * so that the conflict can be shown; `undefined` otherwise.
   */
  readonly current: unknown;

  constructor(message: string, details: ApiErrorDetails) {
    super(message, details.cause === undefined ? undefined : { cause: details.cause });
    this.kind = details.kind;
    this.operationId = details.operationId;
    this.status = details.status;
    this.problem = details.problem ?? null;
    this.requestId = details.requestId ?? null;
    this.current = details.current;
  }
}

const ACCEPT = `application/json, ${PROBLEM_CONTENT_TYPE}`;

/**
 * A client with one method per route. A method resolves to the success body, validated by the
 * route's schema, and rejects with an `ApiError` otherwise; an aborted call rejects with the
 * abort error unchanged.
 *
 * @throws {InvariantError} when two routes share an `operationId`.
 */
export function createApiClient<const Routes extends readonly RouteContract[]>(
  routes: Routes,
  options: ApiClientOptions,
): ApiClient<Routes> {
  const client: Record<string, (request?: RawRequest, call?: CallOptions) => Promise<unknown>> = {};
  for (const route of routes) {
    invariant(!(route.operationId in client), `Two routes are named ${route.operationId}`);
    client[route.operationId] = (request = {}, call = {}) => send(route, request, call, options);
  }
  // Verified boundary: one method per route, keyed by its operationId, with the behavior typed.
  return Object.freeze(client) as unknown as ApiClient<Routes>;
}

interface RawRequest {
  readonly params?: Readonly<Record<string, unknown>>;
  readonly query?: Readonly<Record<string, unknown>>;
  readonly body?: unknown;
  readonly idempotencyKey?: string;
  readonly expectedVersion?: number;
}

/** The value of the request-forgery header (security §6.3); the API accepts any. */
const FORGERY_HEADER_VALUE = 'fetch';

async function send(
  route: RouteContract,
  request: RawRequest,
  { signal }: CallOptions,
  { baseUrl, fetch: fetchImpl = globalThis.fetch, credentials }: ApiClientOptions,
): Promise<unknown> {
  const { operationId } = route;
  const url = `${baseUrl.replace(/\/+$/, '')}${pathOf(route, request.params ?? {})}${queryOf(request.query ?? {})}`;
  const headers = new Headers({ accept: ACCEPT });
  if (isForgeryProtected(route)) headers.set(REQUEST_FORGERY_HEADER, FORGERY_HEADER_VALUE);
  if (request.idempotencyKey !== undefined && idempotencyOf(route) !== null) {
    headers.set(IDEMPOTENCY_KEY_HEADER, request.idempotencyKey);
  }
  if (requiresIfMatch(route)) {
    invariant(
      request.expectedVersion !== undefined,
      `${operationId}: a change to a versioned resource needs its expectedVersion`,
    );
    headers.set(IF_MATCH_HEADER, etagOf(request.expectedVersion));
  }
  let body: string | undefined;
  if (request.body !== undefined) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(request.body);
  }

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: route.method,
      headers,
      ...(body === undefined ? {} : { body }),
      ...(signal === undefined ? {} : { signal }),
      ...(credentials === undefined ? {} : { credentials }),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(`${operationId}: the request did not reach the API`, {
      kind: 'network',
      operationId,
      status: null,
      cause: error,
    });
  }

  const requestId = response.headers.get('x-request-id');
  if (response.status !== route.successStatus) {
    const { problem, current } = await problemOf(route, response);
    throw new ApiError(`${operationId}: the API answered ${String(response.status)}`, {
      kind: 'status',
      operationId,
      status: response.status,
      problem,
      requestId,
      current,
    });
  }

  const schema = route.responses[route.successStatus];
  if (schema === null || schema === undefined) return undefined;
  const parsed = schema.safeParse(await response.json().catch(() => undefined));
  if (parsed.success) return parsed.data;
  const fields = parsed.error.issues.map((issue) => issue.path.join('.') || '(body)').join(', ');
  throw new ApiError(`${operationId}: the response does not match its contract: ${fields}`, {
    kind: 'contract',
    operationId,
    status: response.status,
    requestId,
  });
}

function pathOf(route: RouteContract, params: Readonly<Record<string, unknown>>): string {
  return route.path.replace(/\{([A-Za-z0-9]+)\}/g, (_placeholder, name: string) => {
    const value = params[name];
    invariant(
      typeof value === 'string' || typeof value === 'number',
      `${route.operationId}: path parameter ${name} is missing`,
    );
    return encodeURIComponent(value);
  });
}

function queryOf(query: Readonly<Record<string, unknown>>): string {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    for (const item of Array.isArray(value) ? (value as unknown[]) : [value]) {
      if (item === undefined || item === null) continue;
      invariant(
        typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean',
        `Query parameter ${name} must be a string, number or boolean`,
      );
      search.append(name, String(item));
    }
  }
  const encoded = search.toString();
  return encoded === '' ? '' : `?${encoded}`;
}

async function problemOf(
  route: RouteContract,
  response: Response,
): Promise<{ problem: Problem | null; current: unknown }> {
  if (!(response.headers.get('content-type') ?? '').startsWith(PROBLEM_CONTENT_TYPE)) {
    return { problem: null, current: undefined };
  }
  const body: unknown = await response.json().catch(() => undefined);
  const parsed = Problem.safeParse(body);
  const problem = parsed.success ? parsed.data : null;
  if (problem?.code !== 'version_conflict') return { problem, current: undefined };
  // The conflict's schema in the contract adds the current state (versionConflictOf).
  const conflict = route.responses[response.status as HttpStatus]?.safeParse(body);
  const current: unknown =
    conflict?.success === true && typeof conflict.data === 'object' && conflict.data !== null
      ? Reflect.get(conflict.data, 'current')
      : undefined;
  return { problem, current };
}
