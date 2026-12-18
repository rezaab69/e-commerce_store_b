// The process's cache of Storefront API answers: shared by every instance in Valkey
// (`shared-cache.ts`), falling back to the process's own (`http-cache.ts`) while Valkey is
// unreachable. One per process, for the pages and the proxy (P3-WP9).
import { createUuidV7Generator } from '@sb/core';
import { metrics } from '@opentelemetry/api';

import { env } from '../env.ts';
import { logEvent } from '../log.ts';
import { HttpCache } from './http-cache.ts';
import { SharedHttpCache } from './shared-cache.ts';
import { createValkeyClient, ValkeyCacheBackend } from './valkey-backend.ts';

/** Logs a failure at most once a minute, with the first error of that minute. */
function oncePerMinute(event: string): (error: unknown) => void {
  let last = Number.NEGATIVE_INFINITY;
  return (error) => {
    const now = performance.now();
    if (now - last < 60_000) return;
    last = now;
    logEvent('warn', event, {}, error);
  };
}

const lookups = metrics.getMeter('@sb/storefront').createCounter('sb.storefront.cache.lookups', {
  description:
    'Lookups in the shared cache of Storefront API answers, by store and result; the hit ratio is hit / all (P3.9.5)',
});

/**
 * One per process: the shared cache of API answers in Valkey (`data/shared-cache.ts`), falling back
 * to the process's own (`data/http-cache.ts`) while Valkey is unreachable.
 */
export const answers = new SharedHttpCache({
  backend: new ValkeyCacheBackend(
    createValkeyClient(env.VALKEY_URL, { onError: oncePerMinute('cache.valkey_unavailable') }),
  ),
  fallback: new HttpCache({ now: () => performance.now() }),
  onResult: (result, storeId) => {
    lookups.add(1, { 'sb.store_id': storeId ?? 'none', 'sb.cache.result': result });
  },
  onBackendFailure: oncePerMinute('cache.shared_cache_failed'),
  ids: createUuidV7Generator(),
});
