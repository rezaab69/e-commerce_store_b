// Store resolution by host (storefront §6, step 1). The proxy normalizes the Host header and looks
// the store up. Until stores exist (P1) and are rendered (P3), the lookup knows none: P3.4.1 gives
// it the cached host map with negative caching.

// A hostname of DNS labels, then an optional trailing dot and port.
const HOST_HEADER = /^([a-z0-9-]+(?:\.[a-z0-9-]+)*)\.?(?::\d{1,5})?$/;
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const MAX_HOSTNAME_LENGTH = 253;

/** A Host header's hostname: lowercase, without port or trailing dot; `null` when malformed. */
export function normalizeHost(host: string | null): string | null {
  const hostname = HOST_HEADER.exec(host?.trim().toLowerCase() ?? '')?.[1];
  return hostname !== undefined && hostname.length <= MAX_HOSTNAME_LENGTH ? hostname : null;
}

/**
 * - `store-subdomain`: `<handle>.<storesDomain>`, a store's default address (infrastructure §5).
 * - `custom-domain`: any other hostname, which may be a store's own domain (P5).
 * - `invalid`: no usable Host header; no store can match.
 */
export type HostMatch =
  | { readonly kind: 'store-subdomain'; readonly hostname: string; readonly handle: string }
  | { readonly kind: 'custom-domain'; readonly hostname: string }
  | { readonly kind: 'invalid' };

export function matchHost(host: string | null, storesDomain: string): HostMatch {
  const hostname = normalizeHost(host);
  if (hostname === null) return { kind: 'invalid' };
  const suffix = `.${storesDomain}`;
  if (hostname.endsWith(suffix)) {
    const handle = hostname.slice(0, -suffix.length);
    if (DNS_LABEL.test(handle)) return { kind: 'store-subdomain', hostname, handle };
  }
  return { kind: 'custom-domain', hostname };
}

export interface ResolvedStore {
  readonly storeId: string;
}

export type StoreLookup = (match: Exclude<HostMatch, { kind: 'invalid' }>) => ResolvedStore | null;

/** The lookup until P3.4.1: no host belongs to a store before stores exist. */
const NO_STORES: StoreLookup = () => null;

/** The store a request's host belongs to, or `null` for the platform 404. */
export function resolveStore(
  host: string | null,
  storesDomain: string,
  lookup: StoreLookup = NO_STORES,
): ResolvedStore | null {
  const match = matchHost(host, storesDomain);
  return match.kind === 'invalid' ? null : lookup(match);
}
