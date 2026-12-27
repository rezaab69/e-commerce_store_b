// Whether a translation still says what the source says (P7.9.4): the same texts under the same
// keys, valid ICU, with the same arguments. For tests: it brings the ICU parser.
import { type MessageFormatElement, parse, TYPE } from '@formatjs/icu-messageformat-parser';

export type MessageTree = Readonly<{ [key: string]: string | MessageTree }>;

/** Every text of a catalog with its key: `admin.shell.signOut`. */
export function messageEntries(tree: MessageTree, prefix = ''): readonly [string, string][] {
  return Object.entries(tree).flatMap(([key, value]) => {
    const path = prefix === '' ? key : `${prefix}.${key}`;
    return typeof value === 'string'
      ? [[path, value] as [string, string]]
      : messageEntries(value, path);
  });
}

function collect(elements: readonly MessageFormatElement[], found: Set<string>): Set<string> {
  for (const element of elements) {
    if (element.type === TYPE.literal || element.type === TYPE.pound) continue;
    // A plural is read as a number: translations may write it either way.
    found.add(element.type === TYPE.tag ? `<${element.value}>` : element.value);
    if (element.type === TYPE.tag) collect(element.children, found);
    if (element.type === TYPE.select || element.type === TYPE.plural) {
      for (const { value } of Object.values(element.options)) collect(value, found);
    }
  }
  return found;
}

const argumentsOf = (message: string): string =>
  [...collect(parse(message, { requiresOtherClause: true }), new Set())].sort().join(', ');

/** What is wrong with `translated`, one line each; nothing when it is complete. */
export function differencesOf(
  source: MessageTree,
  translated: MessageTree,
  locale: string,
): readonly string[] {
  const theirs = new Map(messageEntries(translated));
  const problems: string[] = [];
  for (const [key, message] of messageEntries(source)) {
    const translation = theirs.get(key);
    theirs.delete(key);
    if (translation === undefined || translation.trim() === '') {
      problems.push(`${locale}: ${key} is missing`);
      continue;
    }
    try {
      const [expected, found] = [argumentsOf(message), argumentsOf(translation)];
      if (expected !== found) {
        problems.push(`${locale}: ${key} has the arguments [${found}], not [${expected}]`);
      }
    } catch (error) {
      problems.push(`${locale}: ${key} is not a valid message: ${String(error)}`);
    }
  }
  for (const key of theirs.keys()) problems.push(`${locale}: ${key} is not in the source`);
  return problems;
}
