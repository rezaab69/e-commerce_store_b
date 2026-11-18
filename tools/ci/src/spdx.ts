/**
 * SPDX license expressions, as npm packages declare them in their `license` field:
 * `MIT`, `(MIT OR CC0-1.0)`, `Apache-2.0 AND LGPL-3.0-or-later`, `Apache-2.0 WITH LLVM-exception`.
 * AND binds tighter than OR. A license with an exception stays one identifier, so that a policy
 * must allow the combination explicitly.
 */
export type LicenseExpression =
  | { readonly kind: 'license'; readonly id: string }
  | { readonly kind: 'and' | 'or'; readonly operands: readonly LicenseExpression[] };

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9.+-]*$/;

type Token = '(' | ')' | 'AND' | 'OR' | 'WITH' | { readonly id: string };

function tokenize(text: string): Token[] | undefined {
  const tokens: Token[] = [];
  for (const word of text.replaceAll('(', ' ( ').replaceAll(')', ' ) ').split(/\s+/)) {
    if (word === '') continue;
    const upper = word.toUpperCase();
    if (word === '(' || word === ')') tokens.push(word);
    else if (upper === 'AND' || upper === 'OR' || upper === 'WITH') tokens.push(upper);
    else if (IDENTIFIER.test(word)) tokens.push({ id: word });
    else return undefined;
  }
  return tokens;
}

/** Parses an SPDX license expression; returns undefined for anything else. */
export function parseLicenseExpression(text: string): LicenseExpression | undefined {
  const tokens = tokenize(text);
  if (tokens === undefined || tokens.length === 0) return undefined;
  const list: readonly Token[] = tokens;
  let position = 0;

  function sequence(kind: 'and' | 'or'): LicenseExpression | undefined {
    const operator = kind === 'and' ? 'AND' : 'OR';
    const operands: LicenseExpression[] = [];
    for (;;) {
      const operand = kind === 'or' ? sequence('and') : primary();
      if (operand === undefined) return undefined;
      operands.push(operand);
      if (list[position] !== operator) break;
      position += 1;
    }
    return operands.length === 1 ? operands[0] : { kind, operands };
  }

  function primary(): LicenseExpression | undefined {
    const token = list[position];
    position += 1;
    // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- a parser token, not a secret
    if (token === '(') {
      const inner = sequence('or');
      const closing = list[position];
      position += 1;
      return closing === ')' ? inner : undefined;
    }
    if (token === undefined || typeof token === 'string') return undefined;
    if (list[position] !== 'WITH') return { kind: 'license', id: token.id };
    const exception = list[position + 1];
    if (exception === undefined || typeof exception === 'string') return undefined;
    position += 2;
    return { kind: 'license', id: `${token.id} WITH ${exception.id}` };
  }

  const expression = sequence('or');
  return position === list.length ? expression : undefined;
}

/** Whether the expression can be satisfied with the allowed licenses alone. */
export function permits(expression: LicenseExpression, allowed: ReadonlySet<string>): boolean {
  switch (expression.kind) {
    case 'license':
      return allowed.has(expression.id);
    case 'and':
      return expression.operands.every((operand) => permits(operand, allowed));
    case 'or':
      return expression.operands.some((operand) => permits(operand, allowed));
  }
}
