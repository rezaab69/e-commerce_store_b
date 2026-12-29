// Whether a visitor may be measured (SFR-011; P6.5.1; security §10). What a page needs is never asked
// about; statistics and marketing wait for a yes where the law wants one first, and stop at a no
// everywhere. The region comes from the browser's time zone, so that every visitor gets the same page
// and nobody's address is looked up; a zone that is not known to be elsewhere counts as one where
// consent comes first. Used in the browser and by the server.
import type { StorefrontTracking } from '@sb/contracts';
import type { z } from 'zod';

export type ConsentCategory = 'analytics' | 'marketing';

/** The kind of page and what it is about, as an app's frame is told. */
export interface AppPage {
  readonly kind: string;
  readonly resourceId: string | null;
}

/** A window or a pixel of an app (ADR-030), with the address of its page. */
export interface AppFrame {
  readonly id: string;
  readonly kind: 'embed' | 'pixel';
  readonly name: string;
  readonly url: string;
  readonly consent: ConsentCategory | 'none';
}

export interface AppFrames {
  readonly page: AppPage;
  readonly frames: readonly AppFrame[];
}

export type Tracking = z.output<typeof StorefrontTracking> & {
  readonly apps?: AppFrames | undefined;
};
export type ConsentRegion = 'opt_in' | 'opt_out';

/** Whether the store has a pixel at all, an app's among them. */
export const hasPixels = (tracking: Tracking | undefined): boolean =>
  tracking !== undefined &&
  ([tracking.googleAnalyticsId, tracking.metaPixelId, tracking.tagManagerId].some(
    (id) => id !== '',
  ) ||
    tracking.apps?.frames.some(({ kind }) => kind === 'pixel') === true);

/** As `CONSENT_VERSION` of the contracts, whose schemas are too much for a page. */
export const QUESTION_VERSION = 1;

/** Readable by the store's own pages: it says what may run, and proves nothing. */
export const CONSENT_COOKIE = 'sb_consent';
/** Half a year, after which visitors are asked again. */
export const CONSENT_SECONDS = 180 * 24 * 60 * 60;

export interface Choice {
  /** Random, and only in this browser and the record of the choice. */
  readonly id: string;
  readonly analytics: boolean;
  readonly marketing: boolean;
}

const flag = (value: boolean): string => (value ? '1' : '0');

export function cookieOfChoice({ id, analytics, marketing }: Choice): string {
  return `${String(QUESTION_VERSION)}.${flag(analytics)}${flag(marketing)}.${id}`;
}

const STORED = /^(\d+)\.([01])([01])\.([0-9a-f-]{36})$/;

/** The choice in a `Cookie` header or `document.cookie`; `null` when the question is still open. */
export function choiceOf(cookies: string): Choice | null {
  const prefix = `${CONSENT_COOKIE}=`;
  const value = cookies
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  const [, version, analytics, marketing, id] =
    STORED.exec(value?.slice(prefix.length) ?? '') ?? [];
  if (id === undefined || Number(version) !== QUESTION_VERSION) return null;
  return { id, analytics: analytics === '1', marketing: marketing === '1' };
}

/** Continents of the time zone database where tracking may start before a visitor said no. */
export const OPT_OUT = /^(?:Africa|America|Antarctica|Asia|Australia|Pacific|US|Canada)\//;

/**
 * Zones on those continents whose law wants consent first: overseas parts of the European Union,
 * Cyprus, the Canaries' and Spain's African shore, Brazil, Turkey and South Korea.
 */
export const OPT_IN_ZONES: ReadonlySet<string> = new Set(
  (
    'Africa/Ceuta America/Cayenne America/Guadeloupe America/Marigot America/Martinique ' +
    'America/Miquelon America/St_Barthelemy America/Araguaina America/Bahia America/Belem ' +
    'America/Boa_Vista America/Campo_Grande America/Cuiaba America/Eirunepe America/Fortaleza ' +
    'America/Maceio America/Manaus America/Noronha America/Porto_Velho America/Recife ' +
    'America/Rio_Branco America/Santarem America/Sao_Paulo Asia/Famagusta Asia/Istanbul ' +
    'Asia/Nicosia Asia/Seoul Pacific/Noumea Pacific/Tahiti'
  ).split(' '),
);

export function regionOf(timeZone: string | undefined): ConsentRegion {
  if (timeZone === undefined || OPT_IN_ZONES.has(timeZone)) return 'opt_in';
  return OPT_OUT.test(timeZone) ? 'opt_out' : 'opt_in';
}

export interface VisitorState {
  readonly choice: Choice | null;
  readonly region: ConsentRegion;
  /** Global Privacy Control: a browser that says no for its user, everywhere (gpc-spec). */
  readonly refusesAll: boolean;
}

/** Whether visitors here are asked first, by the law or by the store's own choice. */
const isAskedFirst = (mode: Tracking['consent'], region: ConsentRegion): boolean =>
  mode === 'everywhere' || region === 'opt_in';

export function mayTrack(
  category: ConsentCategory,
  mode: Tracking['consent'],
  { choice, region, refusesAll }: VisitorState,
): boolean {
  if (choice !== null) return choice[category];
  return !refusesAll && !isAskedFirst(mode, region);
}

/** Whether to show the question; a browser that refuses has answered it. */
export function isOpen(
  mode: Tracking['consent'],
  { choice, region, refusesAll }: VisitorState,
): boolean {
  return choice === null && !refusesAll && isAskedFirst(mode, region);
}
