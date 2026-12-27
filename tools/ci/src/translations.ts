// Which translations may say something that the English text no longer does (P7.9.4): the English
// text is not what it was, and the translation still is. A person decides whether that matters.
type Tree = Readonly<Record<string, unknown>>;

function texts(tree: unknown, prefix = ''): ReadonlyMap<string, string> {
  if (typeof tree === 'string') return new Map([[prefix, tree]]);
  if (typeof tree !== 'object' || tree === null) return new Map();
  return new Map(
    Object.entries(tree as Tree).flatMap(([key, value]) => [
      ...texts(value, prefix === '' ? key : `${prefix}.${key}`),
    ]),
  );
}

export interface Catalogs {
  readonly source: unknown;
  readonly translated: unknown;
}

/** The keys, in the order of the source. A text that is new, or gone, is the tests' to find. */
export function outdatedTranslations(before: Catalogs, after: Catalogs): readonly string[] {
  const [sourceBefore, translatedBefore] = [texts(before.source), texts(before.translated)];
  const translatedAfter = texts(after.translated);
  return [...texts(after.source)].flatMap(([key, text]) => {
    const previous = sourceBefore.get(key);
    const translation = translatedBefore.get(key);
    const changed = previous !== undefined && previous !== text;
    return changed && translation !== undefined && translation === translatedAfter.get(key)
      ? [key]
      : [];
  });
}
