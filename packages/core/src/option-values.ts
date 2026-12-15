// An option's value as filters name it (P3-WP7): `Name:Value`, written by the storefront's
// addresses and the Storefront API's `option` filter, and stored in the search index's documents.
/**
 * An option's value as the `option` filter names it, `Name:Value`: a `\\` or `:` in the name is
 * escaped with `\\`, so the first `:` that is not separates the two, and the value is as it is.
 */
export function optionFilterValue(name: string, value: string): string {
  return `${name.replaceAll('\\', '\\\\').replaceAll(':', '\\:')}:${value}`;
}

/** The option and value of `Name:Value`, each trimmed; `null` unless both are there. */
export function parseOptionFilterValue(
  text: string,
): { readonly name: string; readonly value: string } | null {
  let name = '';
  for (let index = 0; index < text.length; index += 1) {
    const character = text.charAt(index);
    if (character === '\\' && index + 1 < text.length) {
      index += 1;
      name += text.charAt(index);
    } else if (character === ':') {
      const [option, value] = [name.trim(), text.slice(index + 1).trim()];
      return option === '' || value === '' ? null : { name: option, value };
    } else {
      name += character;
    }
  }
  return null;
}
