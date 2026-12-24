// When someone else saved a part first (storefront §12.5; P5.4.6): where two documents differ, and
// whether a change touches any of it. Our changes go on top of theirs where they do not; a list,
// such as the order of the sections, counts as one place, since positions in it are relative.
import { type JsonPatch, jsonPointer } from '@sb/core';

type Members = Readonly<Record<string, unknown>>;

const isMembers = (value: unknown): value is Members =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => same(item, b[index]));
  }
  if (isMembers(a) && isMembers(b)) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]))
    );
  }
  return a === b;
}

/** The JSON Pointers to the smallest places in which `before` and `after` differ. */
export function changedPlaces(before: unknown, after: unknown): readonly string[] {
  const places: string[] = [];
  const compare = (a: unknown, b: unknown, path: readonly string[]) => {
    if (isMembers(a) && isMembers(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (Object.hasOwn(a, key) && Object.hasOwn(b, key)) compare(a[key], b[key], [...path, key]);
        else places.push(jsonPointer([...path, key]));
      }
    } else if (!same(a, b)) {
      places.push(jsonPointer(path));
    }
  };
  compare(before, after, []);
  return places;
}

/** Whether `patch` reads or writes one of `places`, something in it, or something that holds it. */
export function touches(patch: JsonPatch, places: readonly string[]): boolean {
  const holds = (outer: string, inner: string) => outer === inner || inner.startsWith(`${outer}/`);
  return patch.some((operation) =>
    [operation.path, ...(operation.op === 'move' ? [operation.from] : [])].some((path) =>
      places.some((place) => holds(place, path) || holds(path, place)),
    ),
  );
}
