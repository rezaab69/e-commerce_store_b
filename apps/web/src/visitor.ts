// Who asks, as the proxies in front of the site say it (as the API and the storefront read it).
export function visitorAddress(forwardedFor: string | null, hops: number): string | null {
  if (hops === 0 || forwardedFor === null) return null;
  const addresses = forwardedFor.split(',').map((address) => address.trim());
  const address = addresses.at(-hops) ?? '';
  return /^[\da-fA-F:.]{2,45}$/.test(address) ? address : null;
}
