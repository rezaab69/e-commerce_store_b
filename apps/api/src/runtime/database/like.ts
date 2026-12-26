// Finding a part of a text in SQL, for the lists' search fields.
/** A `LIKE` pattern that finds `text` anywhere: `%`, `_` and `\` in it match themselves. */
export function containing(text: string): string {
  return `%${text.replaceAll(/[\\%_]/g, String.raw`\$&`)}%`;
}
