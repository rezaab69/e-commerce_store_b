// Route contracts (API design §3, tech stack §3.2): every route is defined once, as a plain
// object. The API binds one handler to it, which applies its validation; first-party clients infer
// their types from it; the OpenAPI documents are generated from it.
import { invariant } from '@sb/core';
import type { z } from 'zod';

import { type ApiSurface, surfaceOfPath } from './surfaces.ts';

/** The methods of API design §2. */
export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

export type HttpMethod = (typeof HTTP_METHODS)[number];

/** The statuses a route may declare: the successes of API design §2 and the problems of §7. */
export const HTTP_STATUSES = [
  200, 201, 202, 204, 400, 401, 402, 403, 404, 409, 412, 413, 415, 422, 429, 500, 503,
] as const;

export type HttpStatus = (typeof HTTP_STATUSES)[number];

export const SUCCESS_STATUSES = [200, 201, 202, 204] as const;

export type SuccessStatus = (typeof SUCCESS_STATUSES)[number];

/** The response schema of each status a route declares; `null` is no body (202 or 204). */
export type ResponseSchemas = Partial<Readonly<Record<HttpStatus, z.ZodType | null>>>;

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

/** Everything a handler receives, validated against the contract. */
export interface RouteInput<D extends RouteDefinition> {
  readonly params: RouteParams<D>;
  readonly query: RouteQuery<D>;
  readonly body: RouteBody<D>;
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
 * `storefront` for the Storefront API, whose store comes from the host or a publishable key (P3);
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
  // Verified boundary: successStatusOf returned the one success key of `responses`.
  return Object.freeze({ ...definition, successStatus }) as RouteContract<D>;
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
