// What a browser on the admin's origin sends with every change (security §6.3): the API refuses a
// change to the Auth or Admin API without an allowed Origin and the custom header.
import { REQUEST_FORGERY_HEADER } from '@sb/contracts';

import { LOCAL_DEFAULTS } from '../src/env.ts';

export const BROWSER_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  origin: LOCAL_DEFAULTS.ADMIN_URL,
  [REQUEST_FORGERY_HEADER]: 'fetch',
});

/** The platform console has an origin of its own, and only the Platform API takes it. */
export const CONSOLE_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  ...BROWSER_HEADERS,
  origin: LOCAL_DEFAULTS.CONSOLE_URL,
});
