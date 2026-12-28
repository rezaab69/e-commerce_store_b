// OpenAPI 3.1 documents generated from the route contracts (API design §12), one per surface.
// Schemas come from Zod's JSON Schema output (draft 2020-12, the dialect of OpenAPI 3.1).
import { invariant } from '@sb/core';
import { z } from 'zod';

import { SESSION_COOKIE } from './auth.ts';
import { CART_TOKEN_PATTERN } from './carts.ts';
import { CUSTOMER_TOKEN_PATTERN } from './customers.ts';
import { IDEMPOTENCY_KEY_PATTERN } from './headers.ts';
import { PUBLISHABLE_KEY_PATTERN } from './publishable-keys.ts';
import { isProblemSchema, Problem, PROBLEM_CONTENT_TYPE } from './problem.ts';
import {
  acceptsApiToken,
  type Deprecation,
  type HttpStatus,
  idempotencyOf,
  pipelineStatusesOf,
  requiresIfMatch,
  type RouteContract,
} from './route.ts';
import { API_SURFACE_NAMES, API_SURFACES, type ApiSurface } from './surfaces.ts';

/** A JSON value of the document: plain objects, arrays and primitives. */
type JsonObject = Record<string, unknown>;

export type OpenApiDocument = Readonly<JsonObject>;

export interface OpenApiOptions {
  /** The document's `info.version`. */
  readonly version: string;
}

const OPENAPI_VERSION = '3.1.1';
const JSON_CONTENT_TYPE = 'application/json';
const PRODUCT_NAME = 'StoreBuilder';

const STATUS_TEXT: Readonly<Record<HttpStatus, string>> = {
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  204: 'No Content',
  400: 'Bad Request',
  401: 'Unauthorized',
  402: 'Payment Required',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  412: 'Precondition Failed',
  413: 'Content Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Content',
  428: 'Precondition Required',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

/**
 * The OpenAPI document of one surface: its routes, with every schema that has an `id` (set with
 * `.meta({ id })`) as a named component.
 *
 * @throws {InvariantError} when two routes share an operation ID or a method and path, or two
 *   different schemas claim the same id.
 * @throws {Error} from Zod when a schema cannot be represented in JSON, such as `z.date()`.
 */
export function buildOpenApiDocument(
  surface: ApiSurface,
  routes: readonly RouteContract[],
  { version }: OpenApiOptions,
): OpenApiDocument {
  const schemas = new SchemaCollector();
  const paths: Record<string, JsonObject> = {};
  const operationIds = new Set<string>();
  const tags = new Set<string>();

  for (const route of routes.filter((candidate) => candidate.surface === surface)) {
    invariant(
      !operationIds.has(route.operationId),
      `operationId ${route.operationId} is used twice`,
    );
    operationIds.add(route.operationId);
    const item = (paths[route.path] ??= {});
    const method = route.method.toLowerCase();
    invariant(item[method] === undefined, `${route.method} ${route.path} is defined twice`);
    const operationTags = route.tags ?? [API_SURFACES[surface].title];
    for (const tag of operationTags) tags.add(tag);
    item[method] = operation(route, operationTags, schemas);
  }

  const { title, description } = API_SURFACES[surface];
  return withoutReferences({
    openapi: OPENAPI_VERSION,
    info: { title: `${PRODUCT_NAME} ${title}`, version, description },
    tags: [...tags].map((name) => ({ name })),
    paths,
    components: {
      schemas: schemas.finish(),
      ...(surface === 'admin' ? { securitySchemes: ADMIN_SECURITY_SCHEMES } : {}),
      ...(surface === 'storefront' ? { securitySchemes: STOREFRONT_SECURITY_SCHEMES } : {}),
    },
  });
}

/** Where the text of a contract names our requirements and plans, which readers do not have. */
const REFERENCES =
  / ?\((?:(?:[A-Z]{2,4}-\d{3}|ADR-\d{3}|NFR-[A-Z0-9]+-\d+|P\d+-WP\d+|P\d+\.\d+\.\d+|(?:API design|security|storefront|commerce flows) §[\d.]+)(?:[,;] )?)+\)/g;

function withoutReferences<T>(value: T, key?: string): T {
  if (typeof value === 'string') {
    const isText = key === 'description' || key === 'summary';
    // Verified boundary: a string stays a string, and every other value keeps its shape.
    return (isText ? value.replaceAll(REFERENCES, '') : value) as T;
  }
  if (Array.isArray(value)) return value.map((item) => withoutReferences<unknown>(item)) as T;
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, item]) => [name, withoutReferences<unknown>(item, name)]),
  ) as T;
}

const ADMIN_SECURITY_SCHEMES = Object.freeze({
  session: {
    type: 'apiKey',
    in: 'cookie',
    name: SESSION_COOKIE,
    description: 'The session of a person signed in to the admin.',
  },
  apiToken: {
    type: 'http',
    scheme: 'bearer',
    description: 'An API token of the store, with the permission of `x-permission` (`sbt_…`).',
  },
});

const STOREFRONT_SECURITY_SCHEMES = Object.freeze({
  publishableKey: {
    type: 'apiKey',
    in: 'header',
    name: 'X-Publishable-Key',
    description: 'A publishable key of the store (`pk_…`). It is no secret.',
  },
});

function deprecationOf({ since, sunset, replacedBy }: Deprecation): JsonObject {
  return {
    deprecated: true,
    'x-deprecated-since': since,
    'x-sunset': sunset,
    ...(replacedBy === undefined ? {} : { 'x-replaced-by': replacedBy }),
  };
}

/** One document for each surface that has at least one route, in the order of API design §1. */
export function buildOpenApiDocuments(
  routes: readonly RouteContract[],
  options: OpenApiOptions,
): Partial<Record<ApiSurface, OpenApiDocument>> {
  const documents: Partial<Record<ApiSurface, OpenApiDocument>> = {};
  for (const surface of API_SURFACE_NAMES) {
    if (routes.some((route) => route.surface === surface)) {
      documents[surface] = buildOpenApiDocument(surface, routes, options);
    }
  }
  return documents;
}

function operation(
  route: RouteContract,
  tags: readonly string[],
  schemas: SchemaCollector,
): JsonObject {
  const parameters = [
    ...parametersOf(route.params, 'path', schemas),
    ...parametersOf(route.query, 'query', schemas),
    ...headerParametersOf(route),
  ];
  const responses: JsonObject = {};
  for (const [key, schema] of Object.entries(route.responses)) {
    const status = Number(key) as HttpStatus;
    const description = STATUS_TEXT[status];
    const etag = route.versioned === true && (status === route.successStatus || status === 412);
    responses[key] = {
      description,
      ...(etag ? { headers: ETAG_RESPONSE_HEADER } : {}),
      ...(route.cacheable === true && status === route.successStatus
        ? { headers: CACHE_RESPONSE_HEADERS }
        : {}),
      ...(schema === null
        ? {}
        : { content: { [contentTypeOf(schema)]: { schema: schemas.add(schema, 'output') } } }),
    };
  }
  if (route.cacheable === true) {
    responses['304'] = { description: 'Not Modified', headers: CACHE_RESPONSE_HEADERS };
  }
  // What the request pipeline answers on its own (rate limits, origins, keys, malformed bodies).
  for (const status of pipelineStatusesOf(route)) {
    responses[String(status)] ??= {
      description: STATUS_TEXT[status],
      content: { [PROBLEM_CONTENT_TYPE]: { schema: schemas.add(Problem, 'output') } },
    };
  }
  responses.default = {
    description: 'Problem details',
    content: { [PROBLEM_CONTENT_TYPE]: { schema: schemas.add(Problem, 'output') } },
  };

  return {
    operationId: route.operationId,
    summary: route.summary,
    ...(route.description === undefined ? {} : { description: route.description }),
    tags,
    ...(route.deprecated === undefined ? {} : deprecationOf(route.deprecated)),
    ...(route.surface === 'admin'
      ? {
          security: acceptsApiToken(route)
            ? [{ session: [] }, { apiToken: [] }]
            : [{ session: [] }],
        }
      : {}),
    ...(route.surface === 'storefront' ? { security: [{ publishableKey: [] }] } : {}),
    // The permission the caller needs in the store (API design §5), for SDKs and reviewers.
    ...(route.permission === undefined ? {} : { 'x-permission': route.permission }),
    // The roles of platform staff that may call it (security §13).
    ...(route.staff === undefined ? {} : { 'x-staff-roles': [...route.staff] }),
    // The action the audit log records for a successful call (security §12).
    ...(route.audit === undefined ? {} : { 'x-audit': route.audit }),
    ...(parameters.length === 0 ? {} : { parameters }),
    ...(route.body === undefined
      ? {}
      : {
          requestBody: {
            required: !route.body.safeParse(undefined).success,
            content: { [JSON_CONTENT_TYPE]: { schema: schemas.add(route.body, 'input') } },
          },
        }),
    responses,
  };
}

function parametersOf(
  schema: z.ZodObject | undefined,
  location: 'path' | 'query',
  schemas: SchemaCollector,
): JsonObject[] {
  if (schema === undefined) return [];
  return Object.entries(schema.shape).map(([name, field]: [string, z.ZodType]) => ({
    name,
    in: location,
    required: location === 'path' || !field.safeParse(undefined).success,
    schema: schemas.add(field, 'input'),
  }));
}

function contentTypeOf(schema: z.ZodType): string {
  return isProblemSchema(schema) ? PROBLEM_CONTENT_TYPE : JSON_CONTENT_TYPE;
}

const ETAG_RESPONSE_HEADER = Object.freeze({
  ETag: {
    description: 'The version of the resource, to send as `If-Match` with a change.',
    schema: { type: 'string' },
  },
});

const CACHE_RESPONSE_HEADERS = Object.freeze({
  ETag: {
    description: 'Identifies this response, to send as `If-None-Match`.',
    schema: { type: 'string' },
  },
  'X-Cache-Tags': {
    description: 'What the response depends on, separated by commas, such as `product:prod_…`.',
    schema: { type: 'string' },
  },
});

/** `Idempotency-Key` and `If-Match`, where the route takes them (API design §6.2). */
function headerParametersOf(route: RouteContract): JsonObject[] {
  const headers: JsonObject[] = [];
  const idempotency = idempotencyOf(route);
  if (idempotency !== null) {
    headers.push({
      name: 'Idempotency-Key',
      in: 'header',
      required: idempotency === 'required',
      description:
        'Makes the request safe to retry: for 24 hours the same key and payload get the first ' +
        'response again, and the same key with another payload gets 409.',
      schema: { type: 'string', pattern: IDEMPOTENCY_KEY_PATTERN.source },
    });
  }
  if (route.cacheable === true) {
    headers.push({
      name: 'If-None-Match',
      in: 'header',
      required: false,
      description: 'The `ETag` of a response kept; 304 while it is still the answer.',
      schema: { type: 'string' },
    });
  }
  if (route.surface === 'storefront') {
    headers.push({
      name: 'X-Publishable-Key',
      in: 'header',
      required: false,
      description: 'The key of a headless storefront; required unless the platform’s own calls.',
      schema: { type: 'string', pattern: PUBLISHABLE_KEY_PATTERN.source },
    });
  }
  if (route.cartToken === true) {
    headers.push({
      name: 'X-Cart-Token',
      in: 'header',
      required: true,
      description: 'The token answered when the cart was created; another answers 404.',
      schema: { type: 'string', pattern: CART_TOKEN_PATTERN.source },
    });
  }
  if (route.customerToken === true) {
    headers.push({
      name: 'X-Customer-Token',
      in: 'header',
      required: true,
      description: 'The token of the shopper’s session on this store; any other answers 401.',
      schema: { type: 'string', pattern: CUSTOMER_TOKEN_PATTERN.source },
    });
  }
  if (requiresIfMatch(route)) {
    headers.push({
      name: 'If-Match',
      in: 'header',
      required: true,
      description: 'The `ETag` of the version being changed; another version answers 412.',
      schema: { type: 'string' },
    });
  }
  return headers;
}

type Io = 'input' | 'output';

interface Definition {
  readonly id: string;
  readonly io: Io;
  readonly text: string;
  readonly schema: JsonObject;
}

const LOCAL_REF = '#/$defs/';
const COMPONENT_REF = '#/components/schemas/';

/**
 * Converts schemas and collects their named parts as components. Zod puts every schema with an
 * `id` into the local `$defs` of each conversion; the collector lifts them into
 * `components.schemas` and points the references there. The input form of a schema (request
 * bodies, parameters) can differ from its output form (responses), for example in `required` when
 * a field has a default: the input form is then named `<id>Input`.
 */
class SchemaCollector {
  readonly #definitions = new Map<string, Definition>();
  readonly #trees: { readonly io: Io; readonly tree: JsonObject }[] = [];

  add(schema: z.ZodType, io: Io): JsonObject {
    // Verified boundary: Zod returns a JSON Schema object for every representable schema.
    const { $defs, ...root } = z.toJSONSchema(schema, {
      target: 'draft-2020-12',
      io,
      unrepresentable: 'throw',
    }) as JsonObject;
    // The dialect is the document's (OpenAPI 3.1), not each schema's.
    delete root.$schema;
    for (const [id, definition] of Object.entries(($defs ?? {}) as Record<string, JsonObject>)) {
      this.#define(id, io, definition);
    }
    this.#trees.push({ io, tree: root });
    return root;
  }

  #define(id: string, io: Io, schema: JsonObject): void {
    const key = `${io}:${id}`;
    const text = JSON.stringify(schema);
    const existing = this.#definitions.get(key);
    if (existing === undefined) {
      this.#definitions.set(key, { id, io, text, schema });
      this.#trees.push({ io, tree: schema });
    } else {
      invariant(existing.text === text, `Two different schemas use the id "${id}"`);
    }
  }

  /** The components, named; every reference in the converted schemas now points at them. */
  finish(): Record<string, JsonObject> {
    const names = new Map<string, string>();
    const components: Record<string, JsonObject> = {};
    for (const definition of this.#definitions.values()) {
      const output = this.#definitions.get(`output:${definition.id}`);
      const name =
        definition.io === 'input' && output !== undefined && output.text !== definition.text
          ? `${definition.id}Input`
          : definition.id;
      names.set(`${definition.io}:${definition.id}`, name);
      const existing = components[name];
      if (existing === undefined) components[name] = definition.schema;
      else {
        // Same text: the input and output forms agree and share the component.
        invariant(
          JSON.stringify(existing) === definition.text,
          `Two different schemas are named "${name}"`,
        );
      }
    }
    for (const { io, tree } of this.#trees) rewriteRefs(tree, io, names);
    return components;
  }
}

function rewriteRefs(value: unknown, io: Io, names: ReadonlyMap<string, string>): void {
  if (Array.isArray(value)) {
    for (const item of value) rewriteRefs(item, io, names);
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  const object = value as JsonObject;
  for (const [key, child] of Object.entries(object)) {
    if (key === '$ref' && typeof child === 'string' && child.startsWith(LOCAL_REF)) {
      const name = names.get(`${io}:${child.slice(LOCAL_REF.length)}`);
      invariant(name !== undefined, `Unknown schema reference ${child}`);
      object[key] = `${COMPONENT_REF}${name}`;
    } else {
      rewriteRefs(child, io, names);
    }
  }
}
