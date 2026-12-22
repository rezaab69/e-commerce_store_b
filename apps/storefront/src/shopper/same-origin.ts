// Whether a change was asked for by a page of the store itself (security §6.3; P4.2.4). Stores are
// siblings under one domain, so `SameSite` alone does not keep one store's page from posting to
// another's cart: the browser must say that the request comes from this very origin.

/**
 * - `Sec-Fetch-Site`, which pages cannot forge, decides when the browser sends it.
 * - Otherwise `Origin`, which every browser sends with a POST, must name the request's own host.
 * - A request with neither is refused.
 */
export function isSameOrigin(headers: Headers): boolean {
  const site = headers.get('sec-fetch-site');
  if (site !== null) return site === 'same-origin';
  const origin = headers.get('origin');
  const host = headers.get('host');
  if (origin === null || host === null) return false;
  return URL.canParse(origin) && new URL(origin).host === host.toLowerCase();
}
