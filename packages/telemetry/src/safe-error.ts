// Errors on their way out of the process — into log lines and error reports — carry no data values
// (security §6 and §10; engineering standards §4.2). Two rules achieve it:
//
// 1. An allow-list of fields. Database and cache drivers attach the values they handled to their
//    errors: pg's `detail` and `where` quote row values, ioredis's `command` holds the arguments,
//    drizzle-orm's `params` the query parameters. Only fields that describe the failure without
//    quoting data survive: codes, constraint, table and column names, the parameterized query.
// 2. Query parameters are cut from messages and stacks. drizzle-orm 0.45 writes them into its
//    message (`Failed query: <sql>\nparams: <values>`), and the stack repeats the message.
//
// Causes and the errors of an AggregateError are treated the same way, to a bounded depth.

/** Fields copied from an error; every other own property is left out. */
const ALLOWED_FIELDS = Object.freeze([
  'code',
  'statusCode',
  'severity',
  'constraint',
  'table',
  'column',
  'dataType',
  'schema',
  'routine',
  'query',
]);

const MAX_DEPTH = 5;
const MAX_AGGREGATED = 10;

const REDACTED_PARAMETERS = '\nparams: [redacted]';
/** `\nparams: ...` up to the end of a message. */
const MESSAGE_PARAMETERS = /\nparams: [\s\S]*$/;
/** `\nparams: ...` up to the first stack frame. */
const STACK_PARAMETERS = /\nparams: .*(?:\n(?! {4}at ).*)*/;

export interface SerializedError {
  readonly type: string;
  readonly message: string;
  readonly stack?: string;
  readonly cause?: SerializedError;
  readonly errors?: readonly SerializedError[];
  readonly [field: string]: unknown;
}

/** `text` with any query parameters a failed-query message carries replaced by `[redacted]`. */
export function redactQueryParameters(text: string): string {
  return text.replace(STACK_PARAMETERS, REDACTED_PARAMETERS);
}

/** A log- and report-safe description of a thrown value (pino's `err` serializer uses it). */
export function serializeError(value: unknown): SerializedError {
  return serialize(value, 0, new Set());
}

/**
 * An `Error` with only the safe parts of a thrown value — name, message, stack, allowed fields and
 * cause — for libraries that need an `Error` instance, such as the error reporter.
 */
export function toSafeError(value: unknown): Error {
  return revive(serializeError(value));
}

function serialize(value: unknown, depth: number, seen: Set<unknown>): SerializedError {
  if (!(value instanceof Error)) return describeNonError(value);
  if (seen.has(value)) return { type: 'Error', message: '[circular]' };
  seen.add(value);

  const result: Record<string, unknown> = {
    type: typeOf(value),
    message: value.message.replace(MESSAGE_PARAMETERS, REDACTED_PARAMETERS),
  };
  if (value.stack !== undefined) {
    result.stack = value.stack.replace(STACK_PARAMETERS, REDACTED_PARAMETERS);
  }
  for (const field of ALLOWED_FIELDS) {
    const fieldValue: unknown = Reflect.get(value, field);
    if (typeof fieldValue === 'string' || typeof fieldValue === 'number') {
      result[field] = fieldValue;
    }
  }
  if (depth < MAX_DEPTH) {
    if (value.cause !== undefined) result.cause = serialize(value.cause, depth + 1, seen);
    if (value instanceof AggregateError && Array.isArray(value.errors)) {
      result.errors = (value.errors as unknown[])
        .slice(0, MAX_AGGREGATED)
        .map((error) => serialize(error, depth + 1, seen));
    }
  }
  return result as unknown as SerializedError;
}

function typeOf(error: Error): string {
  const constructorName: unknown = (error.constructor as { name?: unknown } | undefined)?.name;
  return typeof constructorName === 'string' && constructorName !== ''
    ? constructorName
    : error.name;
}

function describeNonError(value: unknown): SerializedError {
  if (value === null || value === undefined) return { type: String(value), message: String(value) };
  if (typeof value === 'string') return { type: 'string', message: value };
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint' ||
    typeof value === 'symbol'
  ) {
    return { type: typeof value, message: value.toString() };
  }
  // An object or a function: its properties could be anything, personal data included.
  return { type: typeof value, message: 'A value that is not an Error was thrown' };
}

function revive(serialized: SerializedError): Error {
  const { type, message, stack, cause, errors, ...fields } = serialized;
  const error =
    errors === undefined ? new Error(message) : new AggregateError(errors.map(revive), message);
  error.name = type;
  // The original's stack, never one pointing here.
  error.stack = stack ?? `${type}: ${message}`;
  if (cause !== undefined) error.cause = revive(cause);
  Object.assign(error, fields);
  return error;
}
