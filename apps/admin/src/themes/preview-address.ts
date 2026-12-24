/** The page at `path` of the store in draft mode; the token is the storefront's `preview`. */
export function previewAddress(storeUrl: string, path: string, token: string): string {
  const url = new URL(path, storeUrl);
  url.searchParams.set('preview', token);
  return url.href;
}
