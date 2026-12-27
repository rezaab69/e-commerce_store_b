/**
 * Machine-readable codes of expected failures, shared by domain code and the API. The API layer
 * maps each code to one HTTP status and returns it as the problem `code` (API design §7), so
 * adding a code is a contract change.
 */
export const ERROR_CODES = [
  'bad_request',
  'unauthenticated',
  'forbidden',
  'plan_limit_exceeded',
  'store_out_of_service',
  'mfa_required',
  'mfa_enrollment_required',
  'reauthentication_required',
  'not_found',
  'conflict',
  'idempotency_conflict',
  'insufficient_stock',
  'cart_locked',
  'version_conflict',
  'precondition_required',
  'payload_too_large',
  'unsupported_media_type',
  'validation_error',
  'discount_not_applicable',
  'rate_limited',
  'payment_failed',
  'internal_error',
  'provider_unavailable',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** A problem with one input field, addressed by its path, for example `variants[0].price.amount`. */
export interface FieldIssue {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

/** Non-sensitive facts about a failure, for example the entitlement a plan lacks. */
export type ErrorMeta = Readonly<Record<string, string | number | boolean>>;

/** An expected failure: the error side of the `Result` a use case returns. */
export interface AppError {
  readonly code: ErrorCode;
  /** Safe to show to API clients: never secrets, internals, or data of another store. */
  readonly message: string;
  readonly issues: readonly FieldIssue[];
  readonly meta: ErrorMeta;
}

export interface AppErrorDetails {
  readonly issues?: readonly FieldIssue[];
  readonly meta?: ErrorMeta;
}

export function appError(
  code: ErrorCode,
  message: string,
  details: AppErrorDetails = {},
): AppError {
  return Object.freeze({
    code,
    message,
    issues: Object.freeze([...(details.issues ?? [])]),
    meta: Object.freeze({ ...details.meta }),
  });
}

/** The resource does not exist, or belongs to another store; by design the two look the same. */
export function notFoundError(resource: string): AppError {
  return appError('not_found', `${resource} not found.`);
}

/** One or more input fields are invalid. */
export function validationError(
  issues: readonly FieldIssue[],
  message = 'One or more fields are invalid.',
): AppError {
  return appError('validation_error', message, { issues });
}

/** Thrown when code reaches a state its own logic rules out: a defect, never an expected failure. */
export class InvariantError extends Error {
  override name = 'InvariantError';
}

/** Throws an `InvariantError` unless `condition` holds. */
export function invariant(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new InvariantError(message);
  }
}

/** Marks a branch the compiler proves unreachable, such as the default of an exhaustive `switch`. */
export function assertNever(value: never): never {
  throw new InvariantError(`Unexpected value: ${String(value)}`);
}
