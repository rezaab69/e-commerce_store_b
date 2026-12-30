// The contracts describe every route and field for the API's documentation, which is generated from
// them. A browser never reads those sentences, and they were a tenth of the admin's first script
// (NFR-PERF-05), so the build leaves them out. Only the `description` and `summary` given to `.meta`
// and `defineRoute` go: data of those names, such as a column called Description, stays as it is. A
// `.meta` that holds nothing but such a text and the schema's name in the documentation goes whole.
import type { Plugin } from 'vite';

const CONTRACTS = /\/packages\/contracts\/src\/.*\.ts$/;
/** A route's summary may not be empty: `defineRoute` checks it. */
const LEFT: Readonly<Record<string, string>> = { description: "''", summary: "'-'", meta: '' };

interface Node {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: unknown;
}

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && 'type' in value && 'start' in value;

/** A text written in the code: alone, in parts, or with values in it. */
function isText(node: unknown): boolean {
  if (!isNode(node)) return false;
  if (node.type === 'Literal') return typeof node.value === 'string';
  if (node.type === 'TemplateLiteral') return true;
  return node.type === 'BinaryExpression' && node.operator === '+' && isText(node.left);
}

/** `….meta(…)` and `defineRoute(…)`: what they are given is for the documentation, or names it. */
function describes({ callee }: Node): boolean {
  if (!isNode(callee)) return false;
  if (callee.type === 'Identifier') return callee.name === 'defineRoute';
  const { property } = callee;
  return callee.type === 'MemberExpression' && isNode(property) && property.name === 'meta';
}

/** Where a `.meta(…)` begins that only the documentation reads, or `null`. */
function onlyDocuments({ arguments: given, callee }: Node, code: string): number | null {
  if (!isNode(callee) || callee.type !== 'MemberExpression' || !Array.isArray(given)) return null;
  const [data] = given as unknown[];
  if (!isNode(callee.property) || !isNode(data) || !Array.isArray(data.properties)) return null;
  const isOne = (property: unknown): boolean =>
    isNode(property) &&
    isNode(property.key) &&
    ['description', 'id'].includes(String(property.key.name ?? property.key.value)) &&
    isText(property.value);
  const properties = data.properties as unknown[];
  return properties.length > 0 && properties.every(isOne)
    ? code.lastIndexOf('.', callee.property.start)
    : null;
}

/** Where the texts are, in order. */
function prose(
  node: unknown,
  code: string,
  found: { start: number; end: number; name: string }[],
): void {
  if (Array.isArray(node)) for (const child of node) prose(child, code, found);
  if (!isNode(node)) return;
  if (node.type === 'CallExpression' && describes(node) && Array.isArray(node.arguments)) {
    const start = onlyDocuments(node, code);
    if (start !== null) {
      found.push({ start, end: node.end, name: 'meta' });
      prose(node.callee, code, found);
      return;
    }
    const [given] = node.arguments as unknown[];
    const properties = isNode(given) && Array.isArray(given.properties) ? given.properties : [];
    for (const property of properties as unknown[]) {
      if (!isNode(property) || !isNode(property.key) || !isNode(property.value)) continue;
      const name = String(property.key.name ?? property.key.value);
      if (!['description', 'summary'].includes(name) || !isText(property.value)) continue;
      found.push({ start: property.value.start, end: property.value.end, name });
    }
  }
  for (const child of Object.values(node)) prose(child, code, found);
}

/** The code without them; each keeps its lines, so that source maps stay right. */
export function withoutProse(code: string, tree: unknown): string {
  const found: { start: number; end: number; name: string }[] = [];
  prose(tree, code, found);
  let [kept, from] = ['', 0];
  for (const { start, end, name } of found.sort((a, b) => a.start - b.start)) {
    const lines = code.slice(start, end).replaceAll(/[^\n]/g, '');
    kept += `${code.slice(from, start)}${LEFT[name] ?? "''"}${lines}`;
    from = end;
  }
  return kept + code.slice(from);
}

export function contractProse(): Plugin {
  return {
    name: 'sb:contract-prose',
    apply: 'build',
    enforce: 'post',
    transform(code, id) {
      if (!CONTRACTS.test(id)) return null;
      return { code: withoutProse(code, this.parse(code)), map: null };
    },
  };
}
