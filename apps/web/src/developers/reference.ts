// The reference of the APIs that other people's programs use (P8.1.2), made from the route contracts'
// OpenAPI documents, so that it cannot say something else than the API does. The Admin API's has only
// what an API token can call: the rest is the admin's own.
import {
  acceptsApiToken,
  buildOpenApiDocument,
  type OpenApiDocument,
  ROUTE_CONTRACTS,
} from '@sb/contracts';

export const API_NAMES = ['admin', 'storefront'] as const;
export type ApiName = (typeof API_NAMES)[number];

export const isApiName = (value: string): value is ApiName =>
  API_NAMES.some((name) => name === value);

type Json = Readonly<Record<string, unknown>>;

/** A field of a body, a parameter, or what a list holds. */
export interface Field {
  readonly name: string;
  readonly type: string;
  readonly required: boolean;
  readonly description: string | null;
  readonly fields: readonly Field[];
}

export interface Shape {
  readonly type: string;
  readonly fields: readonly Field[];
}

export interface OperationReference {
  readonly id: string;
  readonly method: string;
  readonly path: string;
  readonly tag: string;
  readonly summary: string;
  readonly description: string | null;
  readonly permission: string | null;
  readonly deprecated: { readonly sunset: string; readonly replacedBy: string | null } | null;
  readonly parameters: readonly (Field & { readonly place: 'path' | 'query' | 'header' })[];
  readonly body: Shape | null;
  readonly answer: { readonly status: string; readonly shape: Shape | null };
  /** The other statuses it can answer. */
  readonly problems: readonly string[];
}

export interface Reference {
  readonly document: OpenApiDocument;
  readonly operations: ReadonlyMap<string, OperationReference>;
}

/** The parts of an operation in the document that are read here. */
interface Operation {
  readonly operationId: string;
  readonly summary: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly parameters?: readonly {
    readonly name: string;
    readonly in: 'path' | 'query' | 'header';
    readonly required: boolean;
    readonly description?: string;
    readonly schema: Json;
  }[];
  readonly requestBody?: { readonly content: Readonly<Record<string, { readonly schema: Json }>> };
  readonly responses: Readonly<
    Record<string, { readonly content?: Readonly<Record<string, { readonly schema: Json }>> }>
  >;
  readonly 'x-permission'?: string;
  readonly 'x-sunset'?: string;
  readonly 'x-replaced-by'?: string;
}

const REFERENCE = '#/components/schemas/';
/** Below this a schema is named, not spelled out: some hold themselves. */
const DEPTH_MAX = 5;

function documentOf(name: ApiName, version: string): OpenApiDocument {
  const routes = ROUTE_CONTRACTS.filter(
    (route) => route.surface === name && (name !== 'admin' || acceptsApiToken(route)),
  );
  const document = buildOpenApiDocument(name, routes, { version });
  if (name !== 'admin') return document;
  // The session of a person in the admin is no way in for a program.
  const { components, paths } = document as {
    readonly components: { readonly securitySchemes: Json };
    readonly paths: Readonly<Record<string, Readonly<Record<string, Json>>>>;
  };
  const { apiToken } = components.securitySchemes;
  return {
    ...document,
    paths: Object.fromEntries(
      Object.entries(paths).map(([path, methods]) => [
        path,
        Object.fromEntries(
          Object.entries(methods).map(([method, operation]) => [
            method,
            { ...operation, security: [{ apiToken: [] }] },
          ]),
        ),
      ]),
    ),
    components: { ...components, securitySchemes: { apiToken } },
  };
}

class Shapes {
  readonly #schemas: Readonly<Record<string, Json>>;

  constructor(document: OpenApiDocument) {
    // Verified boundary: `buildOpenApiDocument` always writes the components.
    this.#schemas = (document.components as { readonly schemas: Record<string, Json> }).schemas;
  }

  of(schema: Json, depth = 0, within: readonly Json[] = []): Shape {
    return { type: this.#type(schema, []), fields: this.#fields(schema, depth, within) };
  }

  #resolve(schema: Json): Json {
    const reference = schema.$ref;
    return typeof reference === 'string'
      ? (this.#schemas[reference.slice(REFERENCE.length)] ?? {})
      : schema;
  }

  /** `within` are the schemas around this one: JSON values, for one, hold themselves. */
  #type(schema: Json, within: readonly Json[]): string {
    const target = this.#resolve(schema);
    if (within.includes(target)) return 'any';
    const around = [...within, target];
    if ('const' in target) return JSON.stringify(target.const);
    if (Array.isArray(target.enum)) {
      return target.enum.map((value) => JSON.stringify(value)).join(' | ');
    }
    const variants = target.anyOf ?? target.oneOf;
    if (Array.isArray(variants)) {
      const names = (variants as Json[]).map((one) => this.#type(one, around));
      return [...new Set(names)].join(' | ');
    }
    if (Array.isArray(target.type)) return target.type.join(' | ');
    if (target.type === 'array') {
      const item = this.#type((target.items ?? {}) as Json, around);
      return `${item.includes(' | ') ? `(${item})` : item}[]`;
    }
    return typeof target.type === 'string' ? target.type : 'any';
  }

  #fields(schema: Json, depth: number, within: readonly Json[]): readonly Field[] {
    const target = this.#resolve(schema);
    if (depth >= DEPTH_MAX || within.includes(target)) return [];
    const around = [...within, target];
    if (target.type === 'array') return this.#fields((target.items ?? {}) as Json, depth, around);
    const variants = (target.anyOf ?? target.oneOf ?? target.allOf) as Json[] | undefined;
    if (variants !== undefined) {
      // The fields of whichever it is; one that several have is told once.
      const all = variants.flatMap((one) => this.#fields(one, depth, around));
      return all.filter(({ name }, index) => all.findIndex((one) => one.name === name) === index);
    }
    const required = new Set((target.required ?? []) as string[]);
    return Object.entries((target.properties ?? {}) as Record<string, Json>).map(
      ([name, property]) => this.field(name, property, required.has(name), depth + 1, around),
    );
  }

  field(
    name: string,
    schema: Json,
    required: boolean,
    depth = 0,
    within: readonly Json[] = [],
  ): Field {
    const description = schema.description ?? this.#resolve(schema).description;
    return {
      name,
      required,
      description: typeof description === 'string' ? description : null,
      ...this.of(schema, depth, within),
    };
  }
}

function operationOf(
  path: string,
  method: string,
  operation: Operation,
  shapes: Shapes,
): OperationReference {
  const contentOf = (content: Readonly<Record<string, { readonly schema: Json }>> | undefined) => {
    const [only] = Object.values(content ?? {});
    return only === undefined ? null : shapes.of(only.schema);
  };
  const statuses = Object.keys(operation.responses).filter((status) => status !== 'default');
  const success = statuses.find((status) => status.startsWith('2')) ?? '200';
  const sunset = operation['x-sunset'];
  return {
    id: operation.operationId,
    method: method.toUpperCase(),
    path,
    tag: operation.tags?.[0] ?? '',
    summary: operation.summary,
    description: operation.description ?? null,
    permission: operation['x-permission'] ?? null,
    deprecated:
      sunset === undefined ? null : { sunset, replacedBy: operation['x-replaced-by'] ?? null },
    parameters: (operation.parameters ?? []).map((parameter) => {
      const field = shapes.field(parameter.name, parameter.schema, parameter.required);
      return {
        ...field,
        description: parameter.description ?? field.description,
        place: parameter.in,
      };
    }),
    body: contentOf(operation.requestBody?.content),
    answer: { status: success, shape: contentOf(operation.responses[success]?.content) },
    problems: statuses.filter((status) => status !== success),
  };
}

/** The version of the documents: the date of the changelog's newest entry says more to a reader. */
const VERSION = '1';

const known = new Map<ApiName, Reference>();

export function referenceOf(name: ApiName): Reference {
  const kept = known.get(name);
  if (kept !== undefined) return kept;
  const document = documentOf(name, VERSION);
  const shapes = new Shapes(document);
  // Verified boundary: the document was just built, with the shape that `Operation` reads.
  const paths = document.paths as Readonly<Record<string, Readonly<Record<string, Operation>>>>;
  const operations = new Map(
    Object.entries(paths).flatMap(([path, methods]) =>
      Object.entries(methods).map(([method, operation]) => [
        operation.operationId,
        operationOf(path, method, operation, shapes),
      ]),
    ),
  );
  const reference = { document, operations };
  known.set(name, reference);
  return reference;
}

/** The operations under what they are about, in the document's order. */
export function byTag({ operations }: Reference): ReadonlyMap<string, OperationReference[]> {
  return Map.groupBy(operations.values(), ({ tag }) => tag);
}
