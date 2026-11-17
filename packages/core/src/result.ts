/**
 * The outcome of an operation that can fail in an expected way. Expected failures (invalid input,
 * a missing resource, a conflict) are values, not exceptions; exceptions are reserved for the
 * unexpected (engineering standards §4.2).
 */
export type Result<T, E> = Ok<T> | Err<E>;

/** A successful outcome carrying a value. */
export interface Ok<T> {
  readonly ok: true;
  readonly value: T;
}

/** A failed outcome carrying an error. */
export interface Err<E> {
  readonly ok: false;
  readonly error: E;
}

export function ok<T>(value: T): Ok<T> {
  return { ok: true, value };
}

export function err<E>(error: E): Err<E> {
  return { ok: false, error };
}

export function isOk<T>(result: Result<T, unknown>): result is Ok<T> {
  return result.ok;
}

export function isErr<E>(result: Result<unknown, E>): result is Err<E> {
  return !result.ok;
}

/** Transforms the value of a success; a failure is returned unchanged. */
export function mapResult<T, U, E>(result: Result<T, E>, transform: (value: T) => U): Result<U, E> {
  return result.ok ? ok(transform(result.value)) : result;
}

/** Transforms the error of a failure; a success is returned unchanged. */
export function mapError<T, E, F>(result: Result<T, E>, transform: (error: E) => F): Result<T, F> {
  return result.ok ? result : err(transform(result.error));
}

/** Continues with an operation that can itself fail; the first failure short-circuits. */
export function andThen<T, U, E, F>(
  result: Result<T, E>,
  next: (value: T) => Result<U, F>,
): Result<U, E | F> {
  return result.ok ? next(result.value) : result;
}

/** The value of a success, or `fallback` for a failure. */
export function unwrapOr<T>(result: Result<T, unknown>, fallback: T): T {
  return result.ok ? result.value : fallback;
}

/**
 * The value of a success; throws for a failure. Only for places where a failure would be a
 * programming error: constants, test setup, values validated earlier.
 */
export function unwrap<T>(result: Result<T, unknown>): T {
  if (result.ok) {
    return result.value;
  }
  const detail = typeof result.error === 'string' ? `: ${result.error}` : '';
  throw new Error(`unwrap() called on a failed result${detail}`, { cause: result.error });
}
