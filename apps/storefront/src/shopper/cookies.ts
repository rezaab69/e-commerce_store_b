// The cookies of the shopper's routes (storefront §9): of the store's own host only, out of reach
// of scripts, and over HTTPS with the `__Host-` prefix, so that another store on a sibling host
// cannot plant one here.

/** Whether shoppers reach stores over HTTPS decides the name and `Secure`. */
export interface CookieName {
  readonly name: string;
  readonly secure: boolean;
}

const fullName = ({ name, secure }: CookieName): string => (secure ? `__Host-${name}` : name);

const attributesOf = ({ secure }: CookieName): string =>
  `Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;

/** The cookie's value in a request's `Cookie` header; `null` without one. */
export function cookieValue(header: string | null, cookie: CookieName): string | null {
  const prefix = `${fullName(cookie)}=`;
  const pair = (header ?? '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  return pair?.slice(prefix.length) ?? null;
}

/** Keeps `value` until `expiresAt`. */
export function setCookie(
  cookie: CookieName,
  value: string,
  { expiresAt, now }: { readonly expiresAt: Date; readonly now: Date },
): string {
  const seconds = Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 1_000));
  return `${fullName(cookie)}=${value}; Max-Age=${String(seconds)}; ${attributesOf(cookie)}`;
}

export function clearedCookie(cookie: CookieName): string {
  return `${fullName(cookie)}=; Max-Age=0; ${attributesOf(cookie)}`;
}
