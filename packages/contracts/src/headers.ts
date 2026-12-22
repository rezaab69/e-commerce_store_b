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

/** A `GET` of a cacheable route with the `ETag` it has answers 304 while nothing changed. */
export const IF_NONE_MATCH_HEADER = 'if-none-match';

/** A headless storefront's publishable key, which names its store (API design §4). */
export const PUBLISHABLE_KEY_HEADER = 'x-publishable-key';

/** A preview token: the Storefront API answers with the draft theme it names (storefront §11). */
export const PREVIEW_TOKEN_HEADER = 'x-preview-token';

/** Proves the cart a route of the Storefront API names in its path (P4-WP2). */
export const CART_TOKEN_HEADER = 'x-cart-token';

/** Proves a signed-in shopper to the Storefront API, on the store that signed them in (P4-WP3). */
export const CUSTOMER_TOKEN_HEADER = 'x-customer-token';

/**
 * The shopper's own address, named by the storefront server, through whose few addresses every
 * shopper's request comes (P4-WP3). Believed only beside the server's service token.
 */
export const SHOPPER_IP_HEADER = 'x-shopper-ip';

/** The cache tags of a Storefront API response, separated by commas (storefront §8). */
export const CACHE_TAGS_HEADER = 'x-cache-tags';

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
