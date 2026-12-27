// What the site asks the API for: the plans and themes on offer, and the counts of the sign-up
// funnel. Answers are kept for a few minutes; while the API is away, pages say less, and work.
import { type ApiClient, createApiClient } from '@sb/api-client';
import { SITE_ROUTES } from '@sb/contracts';

export type SiteApi = ApiClient<typeof SITE_ROUTES>;

export function createSiteApi(baseUrl: string, fetchImpl?: typeof fetch): SiteApi {
  return createApiClient(SITE_ROUTES, {
    baseUrl,
    ...(fetchImpl === undefined ? {} : { fetch: fetchImpl }),
  });
}

const FRESH_MS = 5 * 60 * 1_000;
/** After a failure, how long until the API is asked again. */
const RETRY_MS = 15 * 1_000;

/**
 * Keeps the last good answer of `load`. It is asked again when the answer is older than five
 * minutes, and an older answer is better than none; `null` when there never was one.
 */
export function remembered<T>(
  load: () => Promise<T>,
  now: () => number,
  onError: (error: unknown) => void,
): () => Promise<T | null> {
  let value: T | null = null;
  let askAgainAt = 0;
  let asking: Promise<void> | null = null;
  return async () => {
    if (now() >= askAgainAt) {
      asking ??= load()
        .then(
          (answer) => {
            value = answer;
            askAgainAt = now() + FRESH_MS;
          },
          (error: unknown) => {
            askAgainAt = now() + RETRY_MS;
            onError(error);
          },
        )
        .finally(() => {
          asking = null;
        });
      await asking;
    }
    return value;
  };
}
