// The door of a store that is not open yet (TEN-007; P5.9.3). A visitor who gives the password
// gets a cookie with the store's access key, which only the current password makes; the proxy
// compares it before any page. No script is needed, and a wrong password leads back to the page
// that asks for it.
import { timingSafeEqual } from 'node:crypto';

import { ApiError } from '@sb/api-client';
import { STORE_PASSWORD_FORM } from '@sb/theme-sdk/runtime';

import { bodyOf } from '../render/request-body.ts';
import { cookieValue, setCookie } from './cookies.ts';
import type { FormsApi } from './forms.ts';
import { isSameOrigin } from './same-origin.ts';

const accessCookieOf = (secure: boolean) => ({ name: 'sb_access', secure });

/** How long a visitor is not asked again, unless the password changes. */
const ACCESS_MS = 30 * 24 * 60 * 60 * 1_000;

const MAX_BODY_BYTES = 4 * 1_024;

/** What the API answers to a wrong password, one no store can have, and to too many. */
const REFUSED: readonly number[] = [403, 422, 429];

/** What a visitor's `Cookie` header holds for the door; `null` without it. */
export function accessOfCookies(header: string | null, secure: boolean): string | null {
  return cookieValue(header, accessCookieOf(secure));
}

/** Whether `held` opens a store whose access key is `key`. */
export function opens(held: string | null, key: string): boolean {
  if (held === null) return false;
  const [given, expected] = [Buffer.from(held), Buffer.from(key)];
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function leadTo(location: string, cookie?: string): Response {
  return new Response(null, {
    status: 303,
    headers: {
      location,
      'cache-control': 'private, no-store',
      ...(cookie === undefined ? {} : { 'set-cookie': cookie }),
    },
  });
}

export interface DoorScope {
  readonly request: Request;
  readonly api: Pick<FormsApi, 'openStorefront'>;
  readonly now: Date;
  readonly secure: boolean;
  readonly onFailure: (error: unknown) => void;
}

export async function doorResponse(scope: DoorScope): Promise<Response> {
  const { request, api, now, secure, onFailure } = scope;
  if (!isSameOrigin(request.headers)) return new Response(null, { status: 403 });
  const sent = await bodyOf(request, MAX_BODY_BYTES);
  const password = new URLSearchParams(sent ?? '').get(STORE_PASSWORD_FORM.field) ?? '';
  const refused = `${STORE_PASSWORD_FORM.page}?${STORE_PASSWORD_FORM.refusedParameter}=1`;
  // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- whether the field was filled in; the API checks the password
  if (password === '') return leadTo(refused);
  try {
    const { accessKey } = await api.openStorefront({ body: { password } });
    const expiresAt = new Date(now.getTime() + ACCESS_MS);
    return leadTo('/', setCookie(accessCookieOf(secure), accessKey, { expiresAt, now }));
  } catch (error) {
    // A wrong password, or too many of them: the page says the same.
    if (error instanceof ApiError && error.status !== null && REFUSED.includes(error.status)) {
      return leadTo(refused);
    }
    onFailure(error);
    return new Response(null, { status: 503, headers: { 'retry-after': '30' } });
  }
}
