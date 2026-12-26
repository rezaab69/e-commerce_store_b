// The visitor of this page as the browser knows them: their choice, where they are, and what their
// browser says for them (`consent.ts`).
import {
  type Choice,
  choiceOf,
  CONSENT_COOKIE,
  CONSENT_SECONDS,
  type ConsentRegion,
  cookieOfChoice,
  regionOf,
  type VisitorState,
} from './consent.ts';
import { CONSENT_PATH } from './paths.ts';

declare global {
  interface Navigator {
    readonly globalPrivacyControl?: boolean;
  }
}

function region(): ConsentRegion {
  try {
    return regionOf(Intl.DateTimeFormat().resolvedOptions().timeZone);
  } catch {
    return 'opt_in';
  }
}

export function visitor(): VisitorState {
  return {
    choice: choiceOf(document.cookie),
    region: region(),
    refusesAll: navigator.globalPrivacyControl === true,
  };
}

/** Keeps the choice in this browser, and sends the record of it (SFR-011). */
export function choose({ analytics, marketing }: Omit<Choice, 'id'>): void {
  const now = visitor();
  // eslint-disable-next-line no-restricted-syntax -- made in the browser, once, for the record's sake
  const id = now.choice?.id ?? crypto.randomUUID();
  const choice = { id, analytics, marketing };
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${CONSENT_COOKIE}=${cookieOfChoice(choice)}; Path=/; Max-Age=${String(CONSENT_SECONDS)}; SameSite=Lax${secure}`;
  void fetch(CONSENT_PATH, {
    method: 'POST',
    keepalive: true,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...choice, region: now.region }),
  }).catch(() => {
    // The browser keeps the choice and follows it all the same.
  });
}
