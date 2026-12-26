// What is told of a visit (ANL-003, MKT-001; security §10): who is no visitor, on what kind of device
// they are, and where they came from. Of a browser's description and of the page before, only these
// few words are kept.

/** Crawlers, previews of links, monitors and programs without a person: they say so themselves. */
const BOT =
  /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|pingdom|curl|wget|python|java\/|go-http|axios|node-fetch|undici|facebookexternalhit|embedly|whatsapp|telegram|scrap/i;

export function isBot(userAgent: string): boolean {
  return !/^mozilla\//i.test(userAgent) || BOT.test(userAgent);
}

export type Device = 'desktop' | 'mobile' | 'tablet';

export function deviceOf(userAgent: string): Device {
  if (/ipad|tablet|android(?!.*mobile)/i.test(userAgent)) return 'tablet';
  return /mobi|iphone|ipod|android/i.test(userAgent) ? 'mobile' : 'desktop';
}

export interface Campaign {
  readonly source?: string | undefined;
  readonly medium?: string | undefined;
  readonly campaign?: string | undefined;
  readonly term?: string | undefined;
  readonly content?: string | undefined;
  readonly clickFrom?: 'google' | 'facebook' | 'tiktok' | 'bing' | undefined;
}

export interface Source {
  readonly source: string;
  readonly medium: string | null;
  readonly campaign: string | null;
}

const DIRECT = 'direct';

/** The sites whose name says more than their address, by the name in their host. */
const KNOWN: ReadonlyMap<string, readonly [string, 'organic' | 'social']> = new Map([
  ['google', ['google', 'organic']],
  ['bing', ['bing', 'organic']],
  ['duckduckgo', ['duckduckgo', 'organic']],
  ['yahoo', ['yahoo', 'organic']],
  ['yandex', ['yandex', 'organic']],
  ['ecosia', ['ecosia', 'organic']],
  ['torob', ['torob', 'organic']],
  ['instagram', ['instagram', 'social']],
  ['facebook', ['facebook', 'social']],
  ['twitter', ['x', 'social']],
  ['tiktok', ['tiktok', 'social']],
  ['pinterest', ['pinterest', 'social']],
  ['youtube', ['youtube', 'social']],
  ['linkedin', ['linkedin', 'social']],
] as const);

const SHORT: ReadonlyMap<string, readonly [string, 'social']> = new Map([
  ['x.com', ['x', 'social']],
  ['t.co', ['x', 'social']],
  ['t.me', ['telegram', 'social']],
  ['web.telegram.org', ['telegram', 'social']],
  ['fb.me', ['facebook', 'social']],
  ['youtu.be', ['youtube', 'social']],
  ['lnkd.in', ['linkedin', 'social']],
] as const);

/** `news.google.co.uk` is `google`: the label before the suffix, which has one or two short parts. */
function siteName(host: string): string {
  const labels = host.split('.');
  const suffix = labels.length > 2 && (labels.at(-2)?.length ?? 0) <= 3 ? 2 : 1;
  return labels.at(-1 - suffix) ?? host;
}

const orNull = (value: string | undefined): string | null =>
  value === undefined || value === '' ? null : value.toLowerCase();

/** The host of an address, without `www.`; `null` for one that is no web address. */
function hostOf(address: string): string | null {
  if (!URL.canParse(address)) return null;
  const { protocol, hostname } = new URL(address);
  return protocol === 'http:' || protocol === 'https:' ? withoutWww(hostname) : null;
}

const withoutWww = (host: string): string => (host.startsWith('www.') ? host.slice(4) : host);

/**
 * Where a visit came from: what its campaign says, else the ad network whose click it was, else the
 * page before. One of the store's own pages is none, so such a visit is `direct`, like one whose
 * browser names nothing.
 */
export function sourceOf(
  {
    referrer = '',
    campaign = {},
  }: { readonly referrer?: string | undefined; readonly campaign?: Campaign | undefined },
  ownHost: string,
): Source {
  const named = orNull(campaign.campaign);
  const source = orNull(campaign.source);
  if (source !== null) return { source, medium: orNull(campaign.medium), campaign: named };
  if (campaign.clickFrom !== undefined) {
    return { source: campaign.clickFrom, medium: 'paid', campaign: named };
  }
  const host = hostOf(referrer);
  if (host === null || host === withoutWww(ownHost)) {
    return { source: DIRECT, medium: null, campaign: named };
  }
  const known = SHORT.get(host) ?? KNOWN.get(siteName(host));
  return known === undefined
    ? { source: host, medium: 'referral', campaign: named }
    : { source: known[0], medium: known[1], campaign: named };
}
