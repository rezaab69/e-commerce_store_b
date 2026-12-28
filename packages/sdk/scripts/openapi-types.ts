// TypeScript from an OpenAPI 3.1 document: a type for each schema and, for each operation, what is
// sent and what is answered. It knows what our own documents use (Zod's JSON Schema) and refuses
// anything else, so that nothing becomes `unknown` unnoticed.

type Json = Readonly<Record<string, unknown>>;

interface Parameter {
  readonly name: string;
  readonly in: 'path' | 'query' | 'header';
  readonly required: boolean;
  readonly schema: Json;
}

interface Operation {
  readonly operationId: string;
  readonly summary: string;
  readonly description?: string;
  readonly deprecated?: boolean;
  readonly security?: readonly Json[];
  readonly parameters?: readonly Parameter[];
  readonly requestBody?: { readonly required: boolean; readonly content: Json };
  readonly responses: Readonly<Record<string, { readonly content?: Json }>>;
  readonly 'x-permission'?: string;
  readonly 'x-sunset'?: string;
  readonly 'x-replaced-by'?: string;
}

export interface TypesOptions {
  /** The security scheme of the clients the types are for; other operations are left out. */
  readonly scheme: string;
  /** Parameters of the path that the client itself fills in. */
  readonly filledIn: readonly string[];
}

/** The headers a caller gives, as the names they have in the SDK; the client sends the others. */
const HEADERS: Readonly<Record<string, readonly [name: string, type: string]>> = {
  'If-Match': ['expectedVersion', 'number'],
  'Idempotency-Key': ['idempotencyKey', 'string'],
  'X-Cart-Token': ['cartToken', 'string'],
  'X-Customer-Token': ['customerToken', 'string'],
};

/** Says nothing about the type: checks on the value, and words about it. */
const REFINEMENTS = new Set([
  'contentEncoding',
  'default',
  'description',
  'examples',
  'exclusiveMaximum',
  'exclusiveMinimum',
  'format',
  'id',
  'maxItems',
  'maximum',
  'maxLength',
  'minItems',
  'minimum',
  'minLength',
  'multipleOf',
  'pattern',
  'title',
  'uniqueItems',
]);

const KNOWN = new Set([
  ...REFINEMENTS,
  '$ref',
  'additionalProperties',
  'allOf',
  'anyOf',
  'const',
  'enum',
  'items',
  'oneOf',
  'prefixItems',
  'properties',
  'propertyNames',
  'required',
  'type',
]);

const REFERENCE = '#/components/schemas/';

const typeName = (id: string): string =>
  id.replace(/[^A-Za-z0-9]/g, '').replace(/^schema/, 'Schema');

const propertyName = (name: string): string =>
  /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name);

const union = (types: readonly string[]): string => {
  const distinct = [...new Set(types)];
  return distinct.length === 1 ? (distinct[0] ?? 'never') : `(${distinct.join(' | ')})`;
};

function comment(lines: readonly (string | undefined)[], indent = ''): string {
  const text = lines
    .filter((line) => line !== undefined)
    .flatMap((line) => line.replaceAll('*/', '*\\/').split('\n'));
  if (text.length === 0) return '';
  if (text.length === 1) return `${indent}/** ${text.join('')} */\n`;
  return `${indent}/**\n${text.map((line) => `${indent} * ${line}`.trimEnd()).join('\n')}\n${indent} */\n`;
}

/** The type of a schema; `seen` collects the components it names. */
export function typeOf(schema: Json, seen = new Set<string>()): string {
  const unknown = Object.keys(schema).filter((key) => !KNOWN.has(key));
  if (unknown.length > 0) throw new Error(`Cannot type a schema with ${unknown.join(', ')}`);
  // Verified boundary: the parts of a JSON Schema have the shapes the specification gives them.
  const of = (value: unknown) => typeOf(value as Json, seen);
  const reference = schema.$ref as string | undefined;
  if (reference !== undefined) {
    const id = reference.slice(REFERENCE.length);
    seen.add(id);
    return typeName(id);
  }
  if ('const' in schema) return JSON.stringify(schema.const);
  if (schema.enum !== undefined) {
    return union((schema.enum as unknown[]).map((value) => JSON.stringify(value)));
  }
  const variants = (schema.anyOf ?? schema.oneOf) as unknown[] | undefined;
  if (variants !== undefined) return union(variants.map(of));
  if (schema.allOf !== undefined) return `(${(schema.allOf as unknown[]).map(of).join(' & ')})`;
  if (Array.isArray(schema.type)) {
    return union((schema.type as string[]).map((type) => of({ ...schema, type })));
  }
  switch (schema.type) {
    case 'string':
    case 'number':
    case 'boolean':
    case 'null':
      return schema.type;
    case 'integer':
      return 'number';
    case 'array':
      if (schema.prefixItems !== undefined) {
        return `readonly [${(schema.prefixItems as unknown[]).map(of).join(', ')}]`;
      }
      return arrayOf(of(schema.items ?? {}));
    case 'object':
      return objectOf(schema, of);
    case undefined:
      return 'unknown';
    default:
      throw new Error(`Cannot type ${JSON.stringify(schema.type)}`);
  }
}

/** `readonly` binds looser than `[]`, so a list of lists needs its brackets. */
const arrayOf = (item: string): string =>
  `readonly ${item.startsWith('readonly ') ? `(${item})` : item}[]`;

function objectOf(schema: Json, of: (value: unknown) => string): string {
  const { additionalProperties: others } = schema;
  const properties = Object.entries((schema.properties ?? {}) as Record<string, Json>);
  const required = new Set((schema.required ?? []) as string[]);
  if (properties.length === 0) {
    if (others === false) return 'Record<string, never>';
    const names = schema.propertyNames as Json | undefined;
    const value = others === undefined || others === true ? 'unknown' : of(others);
    // An index signature, unlike `Record`, may name the type it is part of.
    if (names?.enum === undefined) return `{ readonly [name: string]: ${value} }`;
    const record = `Readonly<Record<${of(names)}, ${value}>>`;
    return required.size === 0 ? `Partial<${record}>` : record;
  }
  const members = properties.map(
    ([name, property]) =>
      `${comment([property.description as string | undefined])}readonly ${propertyName(name)}${
        required.has(name) ? '' : '?'
      }: ${of(property)};`,
  );
  return `{\n${members.join('\n')}\n}`;
}

/** The module of a document: its schemas, `Operations`, and `OPERATIONS` for the client. */
export function typesOf(document: Json, { scheme, filledIn }: TypesOptions): string {
  const schemas = (document.components as { readonly schemas: Record<string, Json> }).schemas;
  const paths = document.paths as Readonly<Record<string, Record<string, Operation>>>;
  const seen = new Set<string>();
  const operations: string[] = [];
  const table: string[] = [];
  for (const [path, methods] of Object.entries(paths)) {
    for (const [method, operation] of Object.entries(methods)) {
      if (operation.security?.some((way) => scheme in way) !== true) continue;
      operations.push(operationOf(operation, filledIn, seen));
      const headers = (operation.parameters ?? []).filter((one) => one.in === 'header');
      table.push(
        `${operation.operationId}: ${JSON.stringify({
          method: method.toUpperCase(),
          path,
          ...(headers.some(({ name }) => name === 'Idempotency-Key') ? { idempotent: true } : {}),
        })},`,
      );
    }
  }
  const named: string[] = [];
  // What a type names is added while the set is walked, so everything reachable is written.
  for (const id of seen) {
    const schema = schemas[id];
    if (schema === undefined) throw new Error(`The document has no schema ${id}`);
    const { description } = schema;
    named.push(
      `${comment([description as string | undefined])}export type ${typeName(id)} = ${typeOf(schema, seen)};`,
    );
  }
  return [
    '// Generated from the OpenAPI document by `pnpm gen:sdk`. Do not edit.',
    ...named,
    `/** What each operation takes and answers. */\nexport interface Operations {\n${operations.join('\n')}\n}`,
    `export const OPERATIONS = {\n${table.join('\n')}\n} as const;`,
    '',
  ].join('\n\n');
}

function operationOf(operation: Operation, filledIn: readonly string[], seen: Set<string>): string {
  const parameters = operation.parameters ?? [];
  const body = operation.requestBody;
  const group = (location: 'path' | 'query'): string | null => {
    const own = parameters.filter(
      (one) => one.in === location && !(location === 'path' && filledIn.includes(one.name)),
    );
    if (own.length === 0) return null;
    const isOptional = own.every(({ required }) => !required);
    const members = own.map(
      ({ name, required, schema }) =>
        `${comment([schema.description as string | undefined])}readonly ${propertyName(name)}${
          required ? '' : '?'
        }: ${typeOf(schema, seen)};`,
    );
    const label = location === 'path' ? 'params' : 'query';
    return `readonly ${label}${isOptional ? '?' : ''}: {\n${members.join('\n')}\n};`;
  };
  const request = [
    group('path'),
    group('query'),
    body === undefined
      ? null
      : `readonly body${body.required ? '' : '?'}: ${typeOf(contentOf(body.content), seen)};`,
    ...parameters.map(({ name, in: location, required }) => {
      const header = location === 'header' ? HEADERS[name] : undefined;
      if (header === undefined) return null;
      // The client makes a key itself when none is given.
      const isRequired = required && name !== 'Idempotency-Key';
      return `readonly ${header[0]}${isRequired ? '' : '?'}: ${header[1]};`;
    }),
  ].filter((part) => part !== null);
  const [, success] =
    Object.entries(operation.responses).find(([status]) => status.startsWith('2')) ?? [];
  const answer =
    success?.content === undefined ? 'undefined' : typeOf(contentOf(success.content), seen);
  const { deprecated, description, summary } = operation;
  const permission = operation['x-permission'];
  const [sunset, replacement] = [operation['x-sunset'], operation['x-replaced-by']];
  return `${comment([
    `${summary}.`,
    description,
    permission === undefined ? undefined : `Needs the permission \`${permission}\`.`,
    deprecated === true
      ? `@deprecated Stops working on ${String(sunset)}.${
          replacement === undefined ? '' : ` Use \`${replacement}\`.`
        }`
      : undefined,
  ])}readonly ${operation.operationId}: {
readonly request: ${request.length === 0 ? '{ readonly params?: never }' : `{\n${request.join('\n')}\n}`};
readonly response: ${answer};
};`;
}

function contentOf(content: Json): Json {
  const [only] = Object.values(content) as { readonly schema: Json }[];
  if (only === undefined) throw new Error('An answer with a body names its content');
  return only.schema;
}
