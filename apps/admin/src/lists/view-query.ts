// What a saved view keeps of a list's address: its search, filters and sort as text, not its page.

const PAGE_FIELDS = new Set(['cursor', 'previous']);

export function viewQueryOf(search: object): Record<string, string> {
  return Object.fromEntries(
    Object.entries(search).filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === 'string' && entry[1] !== '' && !PAGE_FIELDS.has(entry[0]),
    ),
  );
}

export function isSameView(
  left: Readonly<Record<string, string>>,
  right: Readonly<Record<string, string>>,
): boolean {
  const names = Object.keys(left);
  return (
    names.length === Object.keys(right).length && names.every((name) => left[name] === right[name])
  );
}
