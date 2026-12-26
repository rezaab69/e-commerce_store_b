// What an address says about how a visitor came (MKT-001): the campaign parameters every
// advertiser uses, and the identifiers networks add to a click, of which only the network is kept.
const NAMES = ['source', 'medium', 'campaign', 'term', 'content'] as const;
const CLICKS = [
  ['gclid', 'google'],
  ['fbclid', 'facebook'],
  ['ttclid', 'tiktok'],
  ['msclkid', 'bing'],
] as const;

const VALUE_MAX = 100;

export interface VisitCampaign {
  readonly source?: string;
  readonly medium?: string;
  readonly campaign?: string;
  readonly term?: string;
  readonly content?: string;
  readonly clickFrom?: (typeof CLICKS)[number][1];
}

/** The campaign in an address's query; `undefined` without one. */
export function campaignOf(search: string): VisitCampaign | undefined {
  const query = new URLSearchParams(search);
  const named = NAMES.flatMap((name) => {
    const value = query.get(`utm_${name}`)?.trim().slice(0, VALUE_MAX);
    return value === undefined || value === '' ? [] : [[name, value] as const];
  });
  const click = CLICKS.find(([parameter]) => query.has(parameter))?.[1];
  if (named.length === 0 && click === undefined) return undefined;
  return { ...Object.fromEntries(named), ...(click === undefined ? {} : { clickFrom: click }) };
}
