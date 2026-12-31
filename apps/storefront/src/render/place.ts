// Where in a store a page is: the segments of its path, and the path as a shopper sees it.

/** The place a catch-all page is asked for. */
export interface Place {
  /** Decoded, as handles are stored. */
  readonly segments: string[];
  /** Encoded, starting with `/`. */
  readonly path: string;
}

/** The segment as handles are stored; as it is when it does not decode, so that nothing is found. */
function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** The place `segments` name, which Next.js gives a page as they are in the address: encoded. */
export function placeOf(segments: readonly string[] | undefined): Place {
  const own = (segments ?? []).map(decoded);
  return { segments: own, path: `/${own.map(encodeURIComponent).join('/')}` };
}
