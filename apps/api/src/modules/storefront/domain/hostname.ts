// The host of a shopper's request as the domains table holds it: without the port, the dot that
// ends a fully qualified name, and case aside.

const HOSTNAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

/** The hostname in a `Host` header, or `null` for what cannot be one. */
export function hostnameOf(host: string): string | null {
  const name = host
    .trim()
    .toLowerCase()
    .replace(/:[0-9]{1,5}$/, '')
    .replace(/\.$/, '');
  return HOSTNAME.test(name) ? name : null;
}
