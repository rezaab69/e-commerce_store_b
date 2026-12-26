// One read of a product or a collection per request: the route's lookup, the page's metadata and
// structured data, and the sections' loaders all ask for the resource the page shows, by its
// handle or by its identifier. The data client is made once per request (`storeRequest`), so the
// reads it shares live as long as the request. Tags are recorded above it, by each section's
// tagged client, so every section that reads a resource is still tagged with it.
import type { Reference, StorefrontClient } from '@sb/theme-sdk';

type Reader<T> = (reference: Reference) => Promise<T | null>;

function keyOf(reference: Reference): string {
  return 'id' in reference ? `id:${reference.id}` : `handle:${reference.handle.toLowerCase()}`;
}

/** `read`, with each answer kept under both its handle and its identifier. */
function sharing<T extends { readonly id: string; readonly handle: string }>(
  read: Reader<T>,
): Reader<T> {
  const answers = new Map<string, Promise<T | null>>();
  return (reference) => {
    const key = keyOf(reference);
    const kept = answers.get(key);
    if (kept !== undefined) return kept;
    const answer = read(reference);
    answers.set(key, answer);
    answer.then(
      (found) => {
        if (found === null) return;
        for (const other of [keyOf({ id: found.id }), keyOf({ handle: found.handle })]) {
          if (!answers.has(other)) answers.set(other, answer);
        }
      },
      // A failed read is not kept: the next one asks again.
      () => answers.delete(key),
    );
    return answer;
  };
}

/** `client`, reading each product, collection, page and blog once. */
export function sharingReads(client: StorefrontClient): StorefrontClient {
  return Object.freeze({
    ...client,
    products: Object.freeze({
      ...client.products,
      get: sharing((reference) => client.products.get(reference)),
    }),
    collections: Object.freeze({
      ...client.collections,
      get: sharing((reference) => client.collections.get(reference)),
    }),
    pages: Object.freeze({
      ...client.pages,
      get: sharing((reference) => client.pages.get(reference)),
    }),
    blogs: Object.freeze({
      ...client.blogs,
      get: sharing((reference) => client.blogs.get(reference)),
    }),
  });
}
