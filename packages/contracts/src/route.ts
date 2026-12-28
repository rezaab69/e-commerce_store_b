// Route contracts (API design §3, tech stack §3.2): every route is defined once, as a plain
// object. The API binds one handler to it, which applies its validation; first-party clients infer
// their types from it; the OpenAPI documents are generated from it.
import { invariant } from '@sb/core';
import type { z } from 'zod';

import {
  ACCOUNT_PERMISSION,
  isApiTokenPermission,
  isPermission,
  type RoutePermission,
} from './permissions.ts';
import type { PlatformRole } from './platform-roles.ts';
import { isProblemSchema } from './problem-schemas.ts';
import { type ApiSurface, surfaceOfPath } from './surfaces.ts';

/** The methods of API design §2. */
export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

export type HttpMethod = (typeof HTTP_METHODS)[number];

/** The statuses a route may declare: the successes of API design §2 and the problems of §7. */
export const HTTP_STATUSES = [
  200, 201, 202, 204, 400, 401, 402, 403, 404, 409, 412, 413, 415, 422, 428, 429, 500, 503,
] as const;

export type HttpStatus = (typeof HTTP_STATUSES)[number];

export const SUCCESS_STATUSES = [200, 201, 202, 204] as const;

export type SuccessStatus = (typeof SUCCESS_STATUSES)[number];

/** The response schema of each status a route declares; `null` is no body (202 or 204). */
export type ResponseSchemas = Partial<Readonly<Record<HttpStatus, z.ZodType | null>>>;

/** Behavior that will go (API design §9; NFR-MAIN-03): announced, and kept for a year at least. */
export interface Deprecation {
  /** The day it was announced in the changelog: `2027-01-15`. */
  readonly since: string;
  /** The day from which it may be gone, at least 12 months later. */
  readonly sunset: string;
  /** The `operationId` to use instead, when there is one. */
  readonly replacedBy?: string;
}

export interface RouteDefinition {
  /** Unique and camelCase. It is the OpenAPI `operationId` and the typed client's method name. */
  readonly operationId: string;
  readonly surface: ApiSurface;
  readonly method: HttpMethod;
  /** An OpenAPI path template: `/admin/v1/stores/{storeId}/products`. */
  readonly path: `/${string}`;
  readonly summary: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  /**
   * The permission the caller needs (API design §5). Required on every Admin API route, where a
   * route of a store names a permission of the catalog and a route outside every store declares
   * `account`; the other surfaces have none.
   */
  readonly permission?: RoutePermission;
  /**
   * The action an audit entry records for a successful call, `<resource>.<past-tense verb>` such
   * as `member.removed` (security §12; IDN-007). Required on every Admin API route that changes
   * something (any method but `GET`), and on every route of the Platform API with `staff`, reads
   * included: looking at a customer's data is an action too (security §13).
   */
  readonly audit?: string;
  /**
   * The roles of platform staff that may call a route of the Platform API (security §13). Only the
   * routes of the console's own session have none.
   */
  readonly staff?: readonly [PlatformRole, ...PlatformRole[]];
  /**
   * An Admin API `POST` that only calculates, such as the preview of a refund: it has a body and
   * changes nothing, so it declares this in place of an audit action.
   */
  readonly changesNothing?: true;
  /**
   * The person must have proved who they are in the last 15 minutes (security §5.1); otherwise the
   * answer is `reauthentication_required`, with what is asked for in `meta.method`.
   */
  readonly stepUp?: true;
  /**
   * An Admin API route of a store that is about the person who calls, such as what they are told
   * about: an API token, which is nobody, is refused (ADR-026).
   */
  readonly personOnly?: true;
  /** The route will go: its answers say since when and until when (`deprecationHeadersOf`). */
  readonly deprecated?: Deprecation;
  /**
   * An Admin API route of a store that changes something and still works while the store is out of
   * service (TEN-006): `suspended`, such as paying the platform, or `closed`, which means both. Any
   * other change is then refused with `store_out_of_service`; what changes nothing always works.
   */
  readonly worksWhile?: 'suspended' | 'closed';
  /**
   * `required`: the route refuses a request without an `Idempotency-Key` (API design §6.2), as
   * payment sessions, cart completion, refunds, order actions and bulk jobs do. Every other `POST`
   * route of the Admin and Storefront APIs accepts one; see `idempotencyOf`. `never`: the answer
   * holds a secret, which must not be stored for a replay.
   */
  readonly idempotency?: 'required' | 'never';
  /**
   * The resource carries a `version` (data model §2, concurrency): the success response sends it as
   * the `ETag`, and a `PATCH`, `PUT` or `DELETE` must send `If-Match` and declares 412, the
   * conflict with the current state (`versionConflictOf`). See `requiresIfMatch`.
   */
  readonly versioned?: true;
  /**
   * A `GET` of the Storefront API whose response clients may keep (API design §10.3): it carries an
   * `ETag`, the cache tags of what it shows and its own `Cache-Control`, and a request with
   * `If-None-Match` answers 304 while nothing changed.
   */
  readonly cacheable?: true;
  /**
   * A route of the Storefront API that acts on one cart (P4-WP2): the request proves the cart of
   * its path with the token in `X-Cart-Token` (`CART_TOKEN_HEADER`), and a wrong one answers 404.
   */
  readonly cartToken?: true;
  /**
   * A route of the Storefront API for a signed-in shopper (P4-WP3): the request carries the session
   * token in `X-Customer-Token` (`CUSTOMER_TOKEN_HEADER`), and one that is missing, ended or of
   * another store answers 401.
   */
  readonly customerToken?: true;
  /** One property per placeholder of `path`; required when the path has placeholders. */
  readonly params?: z.ZodObject;
  /** Query parameters arrive as strings: number and boolean fields use `z.coerce`. */
  readonly query?: z.ZodObject;
  /** The JSON request body. `GET` and `DELETE` routes have none. */
  readonly body?: z.ZodType;
  /** Exactly one success status (2xx), and the problem statuses the route documents. */
  readonly responses: ResponseSchemas;
}

type SuccessStatusOf<D extends RouteDefinition> = Extract<keyof D['responses'], SuccessStatus>;

/** A validated route definition, as `defineRoute` returns it. */
export type RouteContract<D extends RouteDefinition = RouteDefinition> = D & {
  readonly successStatus: SuccessStatusOf<D>;
};

/** Path parameters after validation; an empty object when the path has no placeholders. */
export type RouteParams<D extends RouteDefinition> = D extends {
  readonly params: infer S extends z.ZodType;
}
  ? z.output<S>
  : Readonly<Record<string, never>>;

/** Query parameters after validation; an empty object when the route declares none. */
export type RouteQuery<D extends RouteDefinition> = D extends {
  readonly query: infer S extends z.ZodType;
}
  ? z.output<S>
  : Readonly<Record<string, never>>;

/** The request body after validation; `undefined` when the route takes none. */
export type RouteBody<D extends RouteDefinition> = D extends {
  readonly body: infer S extends z.ZodType;
}
  ? z.output<S>
  : undefined;

/** The version a versioned update's `If-Match` names; `undefined` for any other route. */
export type RouteExpectedVersion<D extends RouteDefinition> = D extends {
  readonly versioned: true;
  readonly method: 'PATCH' | 'PUT' | 'DELETE';
}
  ? number
  : undefined;

/** Everything a handler receives, validated against the contract. */
export interface RouteInput<D extends RouteDefinition> {
  readonly params: RouteParams<D>;
  readonly query: RouteQuery<D>;
  readonly body: RouteBody<D>;
  /** From `If-Match`: the handler changes the resource only while it still has this version. */
  readonly expectedVersion: RouteExpectedVersion<D>;
}

/** What the server produces for `status`: the input of its schema, before serialization. */
export type RouteReplyBody<
  D extends RouteDefinition,
  S extends keyof D['responses'],
> = D['responses'][S] extends infer T extends z.ZodType ? z.input<T> : undefined;

/** What a client receives for `status`: the output of its schema. */
export type RouteResponseBody<
  D extends RouteDefinition,
  S extends keyof D['responses'],
> = D['responses'][S] extends infer T extends z.ZodType ? z.output<T> : undefined;

/** The path of a store in the Admin API; every route below it acts on that store's data. */
export const STORE_PATH = '/admin/v1/stores/{storeId}';

/**
 * How a route finds the store it acts on (system architecture §7.2): `store-path` for the Admin
 * API routes under `/admin/v1/stores/{storeId}`, which the tenant interceptor scopes to that store;
 * `storefront` for the Storefront API, whose store comes from the request's credential;
 * `null` for a route outside every store. Store routes are the subject of the isolation suite.
 */
export function storeScopeOf(
  route: Pick<RouteDefinition, 'surface' | 'path'>,
): 'store-path' | 'storefront' | null {
  if (route.surface === 'storefront') return 'storefront';
  if (route.path === STORE_PATH || route.path.startsWith(`${STORE_PATH}/`)) return 'store-path';
  return null;
}

const OPERATION_ID = /^[a-z][A-Za-z0-9]*$/;
const LITERAL_SEGMENT = /^[a-z0-9][a-z0-9._-]*$/;
const PLACEHOLDER_SEGMENT = /^\{([a-z][A-Za-z0-9]*)\}$/;

/**
 * Validates a route definition and returns it frozen, with its success status.
 *
 * @throws {InvariantError} when the definition is inconsistent. Contracts are defined at module
 *   load, so a broken contract fails every test and every start of the API.
 */
export function defineRoute<const D extends RouteDefinition>(definition: D): RouteContract<D> {
  const name = `Route ${definition.operationId}`;
  invariant(OPERATION_ID.test(definition.operationId), `${name}: operationId must be camelCase`);
  invariant(definition.summary.trim() !== '', `${name}: the summary must not be empty`);
  invariant(
    surfaceOfPath(definition.path) === definition.surface,
    `${name}: ${definition.path} is not a path of the ${definition.surface} surface`,
  );
  checkParams(name, definition, placeholdersOf(name, definition.path));
  invariant(
    definition.body === undefined ||
      (definition.method !== 'GET' && definition.method !== 'DELETE'),
    `${name}: a ${definition.method} route has no body`,
  );
  const successStatus = successStatusOf(name, definition.responses);
  invariant(
    storeScopeOf(definition) !== 'store-path' ||
      (definition.responses[401] !== undefined && definition.responses[404] !== undefined),
    `${name}: a route of a store must declare 401 and 404, its answer to a stranger`,
  );
  checkPermission(name, definition);
  checkAudit(name, definition);
  checkIdempotency(name, definition);
  checkVersioning(name, definition, successStatus);
  checkStorefront(name, definition);
  checkDeprecation(name, definition);
  invariant(
    definition.personOnly !== true || storeScopeOf(definition) === 'store-path',
    `${name}: only an Admin API route of a store says that it is for people`,
  );
  // Verified boundary: successStatusOf returned the one success key of `responses`.
  return Object.freeze({ ...definition, successStatus }) as RouteContract<D>;
}

/** The build check of API design §3: every Admin API route declares its permission. */
function checkPermission(name: string, definition: RouteDefinition): void {
  const { permission } = definition;
  if (definition.surface !== 'admin') {
    invariant(permission === undefined, `${name}: only Admin API routes declare a permission`);
    return;
  }
  invariant(permission !== undefined, `${name}: an Admin API route must declare its permission`);
  if (storeScopeOf(definition) === 'store-path') {
    invariant(
      isPermission(permission),
      `${name}: a route of a store must declare a permission of the catalog`,
    );
    invariant(
      definition.responses[403] !== undefined,
      `${name}: a route of a store must declare 403, its answer to a member without the permission`,
    );
  } else {
    invariant(
      permission === ACCOUNT_PERMISSION,
      `${name}: a route outside every store declares the ${ACCOUNT_PERMISSION} permission`,
    );
  }
}

const AUDIT_ACTION = /^[a-z][a-z_]*\.[a-z][a-z_]*$/;

/**
 * Every Admin API route that changes something names the action its audit entry records, so that
 * no data-changing admin action goes unrecorded (security §12): the default is to refuse the route.
 */
function checkAudit(name: string, definition: RouteDefinition): void {
  const { audit } = definition;
  checkStaff(name, definition);
  if (definition.surface === 'platform' && definition.staff !== undefined) {
    invariant(
      audit !== undefined && AUDIT_ACTION.test(audit),
      `${name}: a Platform API route must declare its audit action, such as store.viewed`,
    );
    return;
  }
  if (definition.surface !== 'admin') {
    invariant(
      audit === undefined && definition.changesNothing === undefined,
      `${name}: only Admin and Platform API routes declare an audit action`,
    );
    return;
  }
  if (definition.changesNothing === true) {
    invariant(
      definition.method === 'POST',
      `${name}: only a POST declares that it changes nothing`,
    );
  }
  if (definition.method === 'GET' || definition.changesNothing === true) {
    invariant(
      definition.worksWhile === undefined,
      `${name}: what changes nothing always works, also while a store is out of service`,
    );
    invariant(audit === undefined, `${name}: only changing routes declare an audit action`);
    return;
  }
  invariant(
    audit !== undefined,
    `${name}: a changing Admin API route must declare its audit action`,
  );
  invariant(
    AUDIT_ACTION.test(audit),
    `${name}: the audit action must be <resource>.<past-tense verb>, such as member.removed`,
  );
}

/** The console's own session, the only thing of the Platform API that needs no role. */
const CONSOLE_SESSION_PATH = '/platform/v1/session';

/** Deny by default: a route of the Platform API says which roles may call it (security §13). */
function checkStaff(name: string, definition: RouteDefinition): void {
  if (definition.surface !== 'platform') {
    invariant(definition.staff === undefined, `${name}: only Platform API routes name staff roles`);
    return;
  }
  if (
    definition.path === CONSOLE_SESSION_PATH ||
    definition.path.startsWith(`${CONSOLE_SESSION_PATH}/`)
  ) {
    invariant(definition.staff === undefined, `${name}: the console's session needs no role`);
    return;
  }
  invariant(
    definition.staff !== undefined,
    `${name}: a Platform API route must name the staff roles that may call it`,
  );
  invariant(
    definition.responses[401] !== undefined && definition.responses[403] !== undefined,
    `${name}: a Platform API route declares 401 and 403, its answers to everybody else`,
  );
}

/** The surfaces whose `POST` routes accept an `Idempotency-Key` (API design §6.2). */
const IDEMPOTENT_SURFACES: ReadonlySet<ApiSurface> = new Set(['admin', 'storefront']);

/**
 * Whether a route takes an `Idempotency-Key`: `required`, `optional` (every other `POST` of the
 * Admin and Storefront APIs), or `null`. The Auth API takes none: its responses set cookies; nor
 * does a route that answers a secret (`never`).
 */
export function idempotencyOf(
  route: Pick<RouteDefinition, 'surface' | 'method' | 'idempotency'>,
): 'required' | 'optional' | null {
  if (route.method !== 'POST' || !IDEMPOTENT_SURFACES.has(route.surface)) return null;
  return route.idempotency === 'never' ? null : (route.idempotency ?? 'optional');
}

function checkIdempotency(name: string, definition: RouteDefinition): void {
  invariant(
    definition.idempotency === undefined ||
      idempotencyOf({ ...definition, idempotency: 'required' }) !== null,
    `${name}: only POST routes of the Admin and Storefront APIs take an idempotency key`,
  );
}

const IF_MATCH_METHODS: ReadonlySet<HttpMethod> = new Set(['PATCH', 'PUT', 'DELETE']);

/** Whether a request must send `If-Match`: a change to a versioned resource. */
export function requiresIfMatch(route: Pick<RouteDefinition, 'versioned' | 'method'>): boolean {
  return route.versioned === true && IF_MATCH_METHODS.has(route.method);
}

function checkVersioning(name: string, definition: RouteDefinition, success: SuccessStatus): void {
  if (definition.versioned !== true) return;
  const schema = definition.responses[success];
  invariant(
    schema === null || hasField(schema, 'version'),
    `${name}: a versioned route answers the resource, with its version, or nothing`,
  );
  if (requiresIfMatch(definition)) {
    const conflict = definition.responses[412];
    invariant(
      conflict !== undefined &&
        conflict !== null &&
        isProblemSchema(conflict) &&
        hasField(conflict, 'current'),
      `${name}: a change to a versioned resource declares 412 with versionConflictOf(<resource>)`,
    );
  }
}

/** A route of the Storefront API needs a credential, and only its reads may be cached. */
function checkStorefront(name: string, definition: RouteDefinition): void {
  const storefront = storeScopeOf(definition) === 'storefront';
  invariant(
    !storefront || [401, 403, 404].every((status) => Object.hasOwn(definition.responses, status)),
    `${name}: a Storefront API route declares 401, 403 and 404, its answers without a store`,
  );
  invariant(
    definition.cacheable !== true || (storefront && definition.method === 'GET'),
    `${name}: only a GET of the Storefront API is cacheable`,
  );
  invariant(
    definition.cartToken !== true || (storefront && definition.cacheable !== true),
    `${name}: only a Storefront API route takes a cart token, and its answers are not cacheable`,
  );
  invariant(
    definition.customerToken !== true || (storefront && definition.cacheable !== true),
    `${name}: only a Storefront API route takes a customer token, and its answers are not cacheable`,
  );
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The first moment of a day such as `2027-01-15`, in UTC; NaN for anything else. */
function dayStart(day: string): number {
  const at = DAY.test(day) ? Date.parse(`${day}T00:00:00.000Z`) : Number.NaN;
  // `2027-02-30` parses in some engines as a day of March.
  return !Number.isNaN(at) && new Date(at).toISOString().startsWith(day) ? at : Number.NaN;
}

/** Deprecated behavior is kept for at least 12 months (NFR-MAIN-03). */
function checkDeprecation(name: string, { deprecated }: RouteDefinition): void {
  if (deprecated === undefined) return;
  const since = dayStart(deprecated.since);
  const sunset = dayStart(deprecated.sunset);
  invariant(
    !Number.isNaN(since) && !Number.isNaN(sunset),
    `${name}: a deprecation names days, such as 2027-01-15`,
  );
  const earliest = new Date(since);
  earliest.setUTCFullYear(earliest.getUTCFullYear() + 1);
  invariant(
    sunset >= earliest.getTime(),
    `${name}: what is deprecated is kept for at least 12 months`,
  );
}

/**
 * The headers of a deprecated route's answers: `Deprecation` (RFC 9745), the moment as a structured
 * date, and `Sunset` (RFC 8594), an HTTP date. Empty for any other route.
 */
export function deprecationHeadersOf({
  deprecated,
}: Pick<RouteDefinition, 'deprecated'>): Readonly<Record<string, string>> {
  if (deprecated === undefined) return {};
  return {
    deprecation: `@${String(dayStart(deprecated.since) / 1_000)}`,
    sunset: new Date(dayStart(deprecated.sunset)).toUTCString(),
  };
}

/**
 * Whether a request with an API token can be let in (API design §4; ADR-026): a route of a store
 * whose permission a token can have, that is not about a person and asks for no proof of one.
 */
export function acceptsApiToken(
  route: Pick<RouteDefinition, 'surface' | 'path' | 'permission' | 'stepUp' | 'personOnly'>,
): boolean {
  return (
    storeScopeOf(route) === 'store-path' &&
    route.permission !== undefined &&
    isApiTokenPermission(route.permission) &&
    route.stepUp !== true &&
    route.personOnly !== true
  );
}

function hasField(schema: z.ZodType | undefined, field: string): boolean {
  return (
    schema !== undefined &&
    'shape' in schema &&
    typeof schema.shape === 'object' &&
    schema.shape !== null &&
    field in schema.shape
  );
}

/** The surfaces of signed-in people, whose changes are protected against request forgery. */
const FORGERY_PROTECTED_SURFACES: ReadonlySet<ApiSurface> = new Set(['auth', 'admin', 'platform']);

/** Whether a route's requests must carry an allowed `Origin` and the custom header (security §6.3). */
export function isForgeryProtected(route: Pick<RouteDefinition, 'surface' | 'method'>): boolean {
  return route.method !== 'GET' && FORGERY_PROTECTED_SURFACES.has(route.surface);
}

/** Surfaces without rate limits: the system routes serve load balancers and probes. */
const UNLIMITED_SURFACES: ReadonlySet<ApiSurface> = new Set(['system']);

/** Whether a route's requests count against a rate limit (API design §8). */
export function isRateLimited(route: Pick<RouteDefinition, 'surface'>): boolean {
  return !UNLIMITED_SURFACES.has(route.surface);
}

/**
 * The problem statuses the request pipeline itself can answer on a route, whatever its handler
 * does: a body that is malformed, too large or not JSON (400, 413, 415), an invalid path (404), a
 * refused origin (403), a reused or malformed idempotency key (400, 409), a missing `If-Match`
 * (428), a rate limit (429), a defect (500). The OpenAPI documents list them on every operation
 * that does not declare them, and the contract checks accept them.
 */
export function pipelineStatusesOf(route: RouteDefinition): readonly HttpStatus[] {
  const statuses = new Set<HttpStatus>([500]);
  if (route.method !== 'GET') for (const status of [400, 413, 415] as const) statuses.add(status);
  if (route.params !== undefined) statuses.add(404);
  if (isForgeryProtected(route)) statuses.add(403);
  if (idempotencyOf(route) !== null) for (const status of [400, 409] as const) statuses.add(status);
  if (requiresIfMatch(route)) for (const status of [400, 428] as const) statuses.add(status);
  if (isRateLimited(route)) statuses.add(429);
  return [...statuses].toSorted((a, b) => a - b);
}

function placeholdersOf(name: string, path: string): readonly string[] {
  const placeholders: string[] = [];
  for (const segment of path.slice(1).split('/')) {
    const placeholder = PLACEHOLDER_SEGMENT.exec(segment)?.[1];
    if (placeholder === undefined) {
      invariant(LITERAL_SEGMENT.test(segment), `${name}: invalid path segment "${segment}"`);
    } else {
      invariant(!placeholders.includes(placeholder), `${name}: {${placeholder}} appears twice`);
      placeholders.push(placeholder);
    }
  }
  return placeholders;
}

function checkParams(
  name: string,
  definition: RouteDefinition,
  placeholders: readonly string[],
): void {
  const keys = Object.keys(definition.params?.shape ?? {});
  for (const placeholder of placeholders) {
    invariant(keys.includes(placeholder), `${name}: params has no schema for {${placeholder}}`);
  }
  for (const key of keys) {
    invariant(
      placeholders.includes(key),
      `${name}: params.${key} is not a placeholder of the path`,
    );
  }
}

function successStatusOf(name: string, responses: ResponseSchemas): SuccessStatus {
  const successes: SuccessStatus[] = [];
  for (const [key, schema] of Object.entries(responses)) {
    const status = Number(key);
    if (isSuccessStatus(status)) successes.push(status);
    if (status === 204) {
      invariant(schema === null, `${name}: a 204 response has no body; declare it as null`);
    } else if (status !== 202) {
      invariant(schema !== null, `${name}: only a 202 or 204 response may be null`);
    }
  }
  const [success] = successes;
  invariant(
    success !== undefined && successes.length === 1,
    `${name}: declare exactly one success (2xx) response`,
  );
  return success;
}

const SUCCESS_STATUS_SET: ReadonlySet<number> = new Set(SUCCESS_STATUSES);

function isSuccessStatus(status: number): status is SuccessStatus {
  return SUCCESS_STATUS_SET.has(status);
}

/** Whether a route changes something, rather than reading or calculating. */
export function changesSomething(
  route: Pick<RouteDefinition, 'method' | 'changesNothing'>,
): boolean {
  return route.method !== 'GET' && route.changesNothing !== true;
}

/** Whether an Admin API route of a store answers while the store is `suspended` or `closed`. */
export function worksOutOfService(
  route: Pick<RouteDefinition, 'method' | 'changesNothing' | 'worksWhile'>,
  status: 'suspended' | 'closed',
): boolean {
  if (!changesSomething(route)) return true;
  return route.worksWhile === 'closed' || route.worksWhile === status;
}
