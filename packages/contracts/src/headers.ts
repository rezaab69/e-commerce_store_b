// The request and response headers of the API's conventions (API design §2, §4, §6.2 and §8), in
// one place for the server, the typed client and the tests.
import { appError, type AppError, err, ok, type Result } from '@sb/core';

/**
 * The custom header a browser cannot send to another site without a successful preflight
 * (security §6.3). The Auth and Admin APIs refuse a state-changing request without it, or without
 * an allowed `Origin`. Any non-empty value is accepted; the typed client sends `fetch`.
 */
export const REQUEST_FORGERY_HEADER = 'x-requested-with';

/** Makes a `POST` safe to retry (API design §6.2). */
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';

/** Set on a response that replays the stored response to an earlier request with the same key. */
export const IDEMPOTENT_REPLAYED_HEADER = 'idempotent-replayed';

/** A client's key: 1–255 visible ASCII characters, such as a UUID. */
export const IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7e]{1,255}$/;

export const ETAG_HEADER = 'etag';
export const IF_MATCH_HEADER = 'if-match';

/** The rate-limit headers of every limited response (API design §8). */
export const RATE_LIMIT_HEADERS = Object.freeze({
  limit: 'ratelimit-limit',
  remaining: 'ratelimit-remaining',
  reset: 'ratelimit-reset',
  retryAfter: 'retry-after',
});

/** The `ETag` of a versioned resource: its version as a strong entity tag, `"3"`. */
export function etagOf(version: number): string {
  return `"${String(version)}"`;
}

const ETAG = /^"([1-9][0-9]{0,9})"$/;

/**
 * The version an `If-Match` header expects: `precondition_required` (428) without one, and
 * `bad_request` when it is not a single entity tag this API issued.
 */
export function parseIfMatch(value: string | undefined): Result<number, AppError> {
  if (value === undefined || value.trim() === '') {
    return err(
      appError(
        'precondition_required',
        'Send If-Match with the ETag of the version you changed, so that no change is lost.',
      ),
    );
  }
  const version = ETAG.exec(value.trim())?.[1];
  return version === undefined
    ? err(appError('bad_request', 'If-Match must be the ETag of a version of this resource.'))
    : ok(Number(version));
}
