// The process's host map (storefront §6, step 1): what the API says about each hostname, kept for a
// while, and forgotten as soon as the worker announces that a store or a hostname changed (P5.7.5).
import { ApiError } from '@sb/api-client';
import { INVALIDATED_TAGS_CHANNEL } from '@sb/contracts/shared-cache';
import { parseKeyRing } from '@sb/contracts/signed-token';
import { systemClock } from '@sb/core';

import { createStoreApi } from '../data/store-api.ts';
import { listenTo } from '../data/valkey-backend.ts';
import { env } from '../env.ts';
import { HostMap } from './host.ts';
import { tagsIn } from './invalidated-tags.ts';

const keys = parseKeyRing(env.STOREFRONT_SERVICE_KEYS);

/** How long a request waits for the API to say which store a host is. */
const LOOKUP_TIMEOUT_MS = 2_000;

export const hosts = new HostMap({
  now: () => performance.now(),
  lookup: async (hostname) => {
    const api = createStoreApi({
      baseUrl: env.API_URL,
      keys,
      claims: { host: hostname },
      clock: systemClock,
    });
    try {
      return await api.getStorefrontStore(undefined, {
        signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  },
});

listenTo(env.VALKEY_URL, INVALIDATED_TAGS_CHANNEL, {
  onMessage: (message) => {
    hosts.forget(tagsIn(message));
  },
  // Announcements may have been missed meanwhile.
  onListening: () => {
    hosts.expireAll();
  },
});
